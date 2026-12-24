import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ActionResponse,
  NativeActionToggles,
  NotchOpenResult,
  NotchStatePayload,
  ScreenAskInput
} from '../shared/types'
import type { ActionClient, ActOptions } from './action-client'
import type { PasteService } from './dictation/paste'
import type { LiveTranscriber, LiveTurn, LiveTurnHandlers } from './live-asr'
import type { PolishRequest, TranscriptPolisher } from './dictation/llm-polish'
import { DEFAULT_DICTATION_SETTINGS, type DictationSettings } from '../shared/dictation'
import type { ScreenFrame, ScreenService, ScreenTurn } from './screen-service'
import {
  NotchController,
  type NotchFileService,
  type NotchPresenter
} from './notch-controller'

class FakePresenter implements NotchPresenter {
  shown = 0
  hidden = 0
  collapsed = 0
  restingStates: boolean[] = []
  focusableStates: boolean[] = []
  private restingIdle = false
  dismisses = 0
  speechStates: boolean[] = []
  startIds: number[] = []
  stops = 0
  cancels = 0
  states: { phase: string; transcript: string | null; message: string | null }[] = []
  payloads: NotchStatePayload[] = []

  show(): void {
    this.restingIdle = false
    this.shown += 1
  }

  hide(): void {
    this.restingIdle = false
    this.hidden += 1
  }

  collapseToIdle(): void {
    this.restingIdle = true
    this.collapsed += 1
  }

  setRestingEnabled(enabled: boolean): void {
    this.restingStates.push(enabled)
    if (enabled) {
      this.restingIdle = true
    } else if (this.restingIdle) {
      this.hide()
    }
  }

  setKeyboardFocusable(focusable: boolean): void {
    this.focusableStates.push(focusable)
  }

  dismissWithAnimation(): void {
    this.dismisses += 1
  }

  setSpeechActive(active: boolean): void {
    this.speechStates.push(active)
  }

  startSession(sessionId: number): void {
    this.startIds.push(sessionId)
  }

  stopSession(): void {
    this.stops += 1
  }

  cancelSession(): void {
    this.cancels += 1
  }

  update(state: NotchStatePayload): void {
    this.states.push({ phase: state.phase, transcript: state.transcript, message: state.message })
    this.payloads.push(structuredClone(state))
  }
}

class FakeTranscriber implements LiveTranscriber {
  finalText = 'open notepad'
  partialText = 'open'
  throwOnFinal: Error | null = null
  startError: Error | null = null
  pushes = 0
  cancels = 0
  finishCalls = 0

  startTurn(handlers: LiveTurnHandlers = {}): LiveTurn {
    if (this.startError) throw this.startError
    const parent = this
    return {
      push() {
        parent.pushes += 1
        if (parent.partialText) handlers.onPartial?.(parent.partialText)
      },
      async finish() {
        parent.finishCalls += 1
        if (parent.throwOnFinal) throw parent.throwOnFinal
        return { text: parent.finalText, latencyMs: 5, provider: 'fake' }
      },
      cancel() {
        parent.cancels += 1
      }
    }
  }
}

class FakeActionClient implements ActionClient {
  readonly transcripts: string[] = []
  readonly actOptions: (ActOptions | undefined)[] = []
  readonly confirmations: { planId: string; approved: boolean }[] = []
  readonly undos: string[] = []
  readonly screenInputs: ScreenAskInput[] = []
  response: ActionResponse = {
    status: 'ok',
    action: 'open_app',
    message: 'Opening Notepad.',
    dryRun: true
  }
  confirmResponse: ActionResponse = {
    status: 'cancelled',
    action: 'none',
    message: "Okay, I've cancelled that.",
    dryRun: true
  }
  undoResponse: ActionResponse = {
    status: 'ok',
    action: 'undo',
    message: 'Undone.',
    dryRun: true
  }
  screenAnswer = 'The error says the file is missing.'
  screenError: Error | null = null
  failDecision: Error | null = null
  holdNext = false
  onAct?: () => void
  private heldConfirm: ((response: ActionResponse) => void) | null = null

  async act(transcript: string, options?: ActOptions): Promise<ActionResponse> {
    this.transcripts.push(transcript)
    this.actOptions.push(options)
    this.onAct?.()
    return this.response
  }

  async confirm(planId: string, approved: boolean): Promise<ActionResponse> {
    this.confirmations.push({ planId, approved })
    if (this.failDecision) throw this.failDecision
    if (this.holdNext) {
      return new Promise<ActionResponse>((resolve) => {
        this.heldConfirm = resolve
      })
    }
    return this.confirmResponse
  }

  async undo(planId: string): Promise<ActionResponse> {
    this.undos.push(planId)
    if (this.failDecision) throw this.failDecision
    return this.undoResponse
  }

  async askScreen(input: ScreenAskInput): Promise<{ answer: string; model?: string; spokenResponse?: string | null }> {
    this.screenInputs.push({ ...input })
    if (this.screenError) throw this.screenError
    return { answer: this.screenAnswer, model: 'fake-vision' }
  }

  releaseHeld(response = this.confirmResponse): void {
    this.heldConfirm?.(response)
    this.heldConfirm = null
  }
}

class FakePaste implements PasteService {
  readonly pasted: string[] = []
  error: Error | null = null

  async paste(text: string): Promise<void> {
    if (this.error) throw this.error
    this.pasted.push(text)
  }
}

class FakeFileService implements NotchFileService {
  readonly files = new Set<string>()
  readonly dirs = new Set<string>()
  readonly folders = new Map<string, { path: string; totalCount: number; entries: RawFileResult[] }>()
  readonly opened: string[] = []
  readonly revealed: string[] = []
  readonly thumbnails = new Map<string, string | null>()
  readonly copiedPaths: string[] = []
  readonly contextMenuCalls: Array<{
    path: string
    kind: 'file' | 'folder'
    onOpen: () => Promise<void>
  }> = []
  openError: string | null = null
  revealError: string | null = null
  listFolderError: Error | null = null
  thumbnailImpl?: (path: string, kind: 'file' | 'folder') => Promise<string | null>

  isRegularFile(path: string): boolean {
    return this.files.has(path)
  }

  isDirectory(path: string): boolean {
    return this.dirs.has(path)
  }

  async open(path: string): Promise<NotchOpenResult> {
    if (this.openError) return { ok: false, message: this.openError }
    this.opened.push(path)
    return { ok: true }
  }

  async reveal(path: string): Promise<NotchOpenResult> {
    if (this.revealError) return { ok: false, message: this.revealError }
    this.revealed.push(path)
    return { ok: true }
  }

  async listFolder(path: string) {
    if (this.listFolderError) throw this.listFolderError
    const listed = this.folders.get(path)
    if (!listed) throw new Error(`Folder not found: ${path}`)
    return {
      path: listed.path,
      totalCount: listed.totalCount,
      entries: listed.entries.map((entry) => ({ ...entry }))
    }
  }

  async getThumbnail(path: string, kind: 'file' | 'folder'): Promise<string | null> {
    if (this.thumbnailImpl) return this.thumbnailImpl(path, kind)
    return this.thumbnails.get(path) ?? null
  }

  showContextMenu(
    path: string,
    kind: 'file' | 'folder',
    onOpen: () => Promise<void>
  ): void {
    this.contextMenuCalls.push({ path, kind, onOpen })
  }

  copyPath(path: string): void {
    this.copiedPaths.push(path)
  }
}

const SCREEN_FRAME: ScreenFrame = {
  imageBase64: 'iVBORw0KGgoAAAANSUhEUg==',
  mimeType: 'image/png'
}

class FakeScreenService implements ScreenService {
  begins = 0
  finishes = 0
  captures = 0
  cancels = 0
  recordAudioRmsCalls: Array<{ rms: number; durationMs?: number }> = []
  turn: ScreenTurn = { marked: false, frame: null, error: null }
  frame: ScreenFrame = SCREEN_FRAME
  finishError: Error | null = null
  finishGate: Promise<void> | null = null
  captureError: Error | null = null

  begin(): void {
    this.begins += 1
  }

  recordAudioRms(rms: number, durationMs?: number): void {
    this.recordAudioRmsCalls.push({ rms, durationMs })
  }

  async finish(): Promise<ScreenTurn> {
    this.finishes += 1
    if (this.finishGate) await this.finishGate
    if (this.finishError) throw this.finishError
    return this.turn
  }

  async capture(): Promise<ScreenFrame> {
    this.captures += 1
    if (this.captureError) throw this.captureError
    return this.frame
  }

  cancel(): void {
    this.cancels += 1
  }
}

function setup(options: {
  screen?: FakeScreenService
  screenResultVisibleMs?: number
  polishLlm?: TranscriptPolisher
  dictation?: DictationSettings
  ensureSpeechReady?: () => boolean
  dictationCoordinator?: ConstructorParameters<typeof NotchController>[0]['dictationCoordinator']
  dictationCapture?: ConstructorParameters<typeof NotchController>[0]['dictationCapture']
  mediaDuck?: ConstructorParameters<typeof NotchController>[0]['mediaDuck']
  restingEnabled?: boolean
  getActionToggles?: () => NativeActionToggles
  getTargetEditable?: () => boolean | null
  onClearStagedPrompt?: () => void
  onClearStagedDraft?: () => void
} = {}) {
  const presenter = new FakePresenter()
  const transcriber = new FakeTranscriber()
  const actionClient = new FakeActionClient()
  const paste = new FakePaste()
  const files = new FakeFileService()
  const activities: string[] = []
  let turnCompletes = 0
  const controller = new NotchController({
    presenter,
    getTranscriber: () => transcriber,
    actionClient,
    paste,
    fileService: files,
    screen: options.screen,
    dictationCoordinator: options.dictationCoordinator,
    dictationCapture: options.dictationCapture,
    ensureSpeechReady: options.ensureSpeechReady,
    mediaDuck: options.mediaDuck,
    restingEnabled: options.restingEnabled,
    ...(options.getActionToggles ? { getActionToggles: options.getActionToggles } : {}),
    ...(options.getTargetEditable ? { getTargetEditable: options.getTargetEditable } : {}),
    ...(options.onClearStagedPrompt ? { onClearStagedPrompt: options.onClearStagedPrompt } : {}),
    ...(options.onClearStagedDraft ? { onClearStagedDraft: options.onClearStagedDraft } : {}),
    screenResultVisibleMs: options.screenResultVisibleMs,
    polishLlm: options.polishLlm,
    getDictationSettings: () => options.dictation ?? DEFAULT_DICTATION_SETTINGS,
    onActivity: (activity) => activities.push(activity.phase),
    onTurnComplete: () => {
      turnCompletes += 1
    },
    endFallbackMs: 700,
    resultVisibleMs: 2_000,
    errorVisibleMs: 3_500,
    now: () => 1_000
  })
  return {
    presenter,
    transcriber,
    actionClient,
    paste,
    files,
    screen: options.screen,
    activities,
    turnCompletes: () => turnCompletes,
    controller
  }
}

function speech(seconds = 1, rate = 16_000): Float32Array {
  return new Float32Array(Math.round(seconds * rate)).fill(0.1)
}

const TAX_DIR = resolve('KestrelTests', '2025 Tax Returns')

interface RawFileResult {
  [key: string]: unknown
  name: string
  path: string
  kind?: 'file' | 'folder'
  extension?: string | null
  sizeBytes: number | null
  modified: string
}

function fileResult(
  name: string,
  options: {
    dir?: string
    kind?: 'file' | 'folder'
    extension?: string | null
    sizeBytes?: number | null
    modified?: string
  } = {}
): RawFileResult {
  const kind = options.kind ?? 'file'
  return {
    name,
    path: join(options.dir ?? TAX_DIR, name),
    ...(options.kind ? { kind: options.kind } : {}),
    ...(options.extension !== undefined ? { extension: options.extension } : {}),
    sizeBytes:
      kind === 'folder'
        ? null
        : 'sizeBytes' in options
          ? (options.sizeBytes ?? null)
          : 1_024,
    modified: options.modified ?? '2025-03-14T12:00:00+00:00'
  }
}

async function runFileSearch(
  context: ReturnType<typeof setup>,
  results: RawFileResult[],
  options: { register?: boolean } = {}
): Promise<void> {
  if (options.register ?? true) {
    for (const result of results) {
      if (result.kind === 'folder') {
        context.files.dirs.add(result.path)
      } else {
        context.files.files.add(result.path)
      }
    }
  }
  context.actionClient.response = {
    status: 'ok',
    action: 'search_files',
    message: `I found ${results.length} file(s).`,
    results
  }
  context.controller.start()
  context.controller.pushAudio(speech(1), 16_000)
  context.controller.stop()
  context.controller.audioEnded()
  await vi.advanceTimersByTimeAsync(0)
}

async function runTurn(
  context: ReturnType<typeof setup>,
  response: ActionResponse
): Promise<void> {
  context.actionClient.response = response
  context.controller.start()
  context.controller.pushAudio(speech(1), 16_000)
  context.controller.stop()
  context.controller.audioEnded()
  await vi.advanceTimersByTimeAsync(0)
}

async function completeTurn(context: ReturnType<typeof setup>): Promise<void> {
  context.controller.start()
  context.controller.pushAudio(speech(1), 16_000)
  context.controller.stop()
  context.controller.audioEnded()
  await vi.advanceTimersByTimeAsync(0)
}

const PENDING_DELETE: ActionResponse = {
  status: 'pending',
  action: 'delete_file',
  message: 'Delete "report.pdf"? Approval needed.',
  requiresConfirmation: true,
  risk: 'write',
  planId: 'plan-1',
  target: join(TAX_DIR, 'report.pdf'),
  dryRun: false
}

const CREATED_FILE: ActionResponse = {
  status: 'ok',
  action: 'create_file',
  message: `Created "notes.txt" in ${TAX_DIR}.`,
  planId: 'plan-2',
  target: join(TAX_DIR, 'notes.txt'),
  canUndo: true,
  dryRun: false
}

describe('NotchController', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the notch and emits listening on start', () => {
    const { presenter, controller } = setup()

    controller.start()

    expect(presenter.shown).toBe(1)
    expect(presenter.startIds).toEqual([1])
    expect(presenter.states).toEqual([
      { phase: 'listening', transcript: null, message: null }
    ])

    controller.dispose()
  })

  it('emits acting while working, then result with card and final speech', async () => {
    const { presenter, controller, actionClient } = setup()
    actionClient.response = {
      status: 'ok',
      action: 'weather',
      message: 'Weather for India: 29°C, Clear.',
      card: {
        kind: 'weather',
        location: 'India',
        temperature: '29°C',
        low: '17°',
        condition: 'Clear',
        icon: 'sun'
      },
      spokenResponse: 'The forecast returned clear skies today with a high of 29.'
    }

    let phasesDuringAct: string[] = []
    actionClient.onAct = () => {
      phasesDuringAct = presenter.payloads.map((p) => p.phase)
    }

    controller.start()
    controller.pushAudio(speech(1), 16_000)
    controller.stop()
    controller.audioEnded()
    await vi.advanceTimersByTimeAsync(0)

    expect(phasesDuringAct.at(-1)).toBe('acting')
    expect(phasesDuringAct).not.toContain('result')

    const actingPayload = presenter.payloads.find((p) => p.phase === 'acting')
    expect(actingPayload?.message).toBe('Working on it…')

    const resultPayload = presenter.payloads.find((p) => p.phase === 'result')
    expect(resultPayload?.card?.kind).toBe('weather')
    expect(resultPayload?.spoken).toBe('The forecast returned clear skies today with a high of 29.')

    controller.dispose()
  })

  it('shows no live transcript while listening and a transcribing status until the final text', async () => {
    const { presenter, controller } = setup()
    controller.start()
    controller.pushAudio(speech(1), 16_000)

    expect(presenter.states.every((state) => state.transcript === null)).toBe(true)
    expect(presenter.states.at(-1)).toEqual({
      phase: 'listening',
      transcript: null,
      message: null
    })

    controller.stop()
    expect(presenter.states.at(-1)).toEqual({
      phase: 'processing',
      transcript: null,
      message: 'Transcribing...'
    })

    controller.dispose()
  })

  it('polishes the final text for the notch but sends the raw transcript to the action', async () => {
    const requests: PolishRequest[] = []
    const { presenter, controller, actionClient } = setup({
      polishLlm: {
        async polish(request) {
          requests.push(request)
          return 'Open notepad, please'
        }
      }
    })

    controller.start()
    controller.pushAudio(speech(1), 16_000)
    controller.stop()
    controller.audioEnded()
    await vi.advanceTimersByTimeAsync(0)

    expect(actionClient.transcripts).toEqual(['open notepad'])
    expect(requests.map((request) => request.text)).toEqual(['open notepad'])
    const acting = presenter.payloads.find((payload) => payload.phase === 'acting')
    expect(acting?.transcript).toBe('Open notepad, please')
    expect(presenter.states.at(-1)?.transcript).toBe('Open notepad, please')

    controller.dispose()
  })

  it('falls back to the rule polish when the LLM polisher fails', async () => {
    const { presenter, controller, actionClient } = setup({
      polishLlm: {
        async polish() {
          throw new Error('polish is unavailable')
        }
      }
    })

    controller.start()
    controller.pushAudio(speech(1), 16_000)
    controller.stop()
    controller.audioEnded()
    await vi.advanceTimersByTimeAsync(0)

    expect(actionClient.transcripts).toEqual(['open notepad'])
    expect(presenter.states.at(-1)?.transcript).toBe('Open notepad')

    controller.dispose()
  })

  it('applies spellings and shortcuts to both notch display and actionClient without LLM-rewriting action text', async () => {
    const requests: PolishRequest[] = []
    const dictation: DictationSettings = {
      ...DEFAULT_DICTATION_SETTINGS,
      polishStyle: 'light',
      spellingEntries: [{ id: 's1', text: 'Kanuel', description: 'kay null' }],
      replacementEntries: [{ id: 'r1', title: 'my email', content: 'faiz@company.com' }]
    }
    const { presenter, controller, actionClient, transcriber } = setup({
      dictation,
      polishLlm: {
        async polish(request) {
          requests.push(request)
          return 'Please send faiz@company.com to Kanuel right away!'
        }
      }
    })
    transcriber.finalText = 'um send my email to kay null'

    controller.start()
    controller.pushAudio(speech(1), 16_000)
    controller.stop()
    controller.audioEnded()
    await vi.advanceTimersByTimeAsync(0)

    expect(requests).toHaveLength(1)
    expect(requests[0]?.replacements).toEqual(dictation.replacementEntries)
    expect(requests[0]?.dictionary).toEqual(dictation.spellingEntries)
    expect(actionClient.transcripts).toEqual(['um send faiz@company.com to Kanuel'])
    expect(presenter.payloads.find((p) => p.phase === 'acting')?.transcript).toBe(
      'Please send faiz@company.com to Kanuel right away!'
    )
    expect(presenter.states.at(-1)?.transcript).toBe(
      'Please send faiz@company.com to Kanuel right away!'
    )

    controller.dispose()
  })

  it('applies spellings and shortcuts when polishStyle is none, when polishLlm is missing, or when it throws', async () => {
    const baseDictation: DictationSettings = {
      ...DEFAULT_DICTATION_SETTINGS,
      spellingEntries: [{ id: 's1', text: 'Kanuel', description: 'kay null' }],
      replacementEntries: [{ id: 'r1', title: 'my email', content: 'faiz@company.com' }]
    }

    const cases = [
      {
        dictation: { ...baseDictation, polishStyle: 'none' as const },
        polishLlm: {
          async polish() {
            throw new Error('should not be called')
          }
        },
        expectedDisplay: 'send faiz@company.com to Kanuel'
      },
      {
        dictation: { ...baseDictation, polishStyle: 'light' as const },
        polishLlm: undefined,
        expectedDisplay: 'Send faiz@company.com to Kanuel'
      },
      {
        dictation: { ...baseDictation, polishStyle: 'light' as const },
        polishLlm: {
          async polish() {
            throw new Error('llm down')
          }
        },
        expectedDisplay: 'Send faiz@company.com to Kanuel'
      }
    ]

    for (const testCase of cases) {
      const { presenter, controller, actionClient, transcriber } = setup({
        dictation: testCase.dictation,
        polishLlm: testCase.polishLlm
      })
      transcriber.finalText = 'send my email to kay null'

      controller.start()
      controller.pushAudio(speech(1), 16_000)
      controller.stop()
      controller.audioEnded()
      await vi.advanceTimersByTimeAsync(0)

      expect(actionClient.transcripts).toEqual(['send faiz@company.com to Kanuel'])
      expect(presenter.states.at(-1)?.transcript).toBe(testCase.expectedDisplay)
      controller.dispose()
    }
  })

  it('does not rewrite typed Agent input with spellings or shortcuts', async () => {
    const dictation: DictationSettings = {
      ...DEFAULT_DICTATION_SETTINGS,
      polishStyle: 'light',
      spellingEntries: [{ id: 's1', text: 'Kanuel', description: 'kay null' }],
      replacementEntries: [{ id: 'r1', title: 'my email', content: 'faiz@company.com' }]
    }
    const { presenter, controller, actionClient } = setup({ dictation })

    await controller.submitText('send my email to kay null')

    expect(actionClient.transcripts).toEqual(['send my email to kay null'])
    expect(presenter.states.at(-1)?.transcript).toBe('send my email to kay null')
    controller.dispose()
  })

  it('normalizes spellings and shortcuts on screen-question and marked-screen voice turns', async () => {
    const dictation: DictationSettings = {
      ...DEFAULT_DICTATION_SETTINGS,
      polishStyle: 'none',
      spellingEntries: [{ id: 's1', text: 'Kanuel', description: 'kay null' }],
      replacementEntries: [{ id: 'r1', title: 'my email', content: 'faiz@company.com' }]
    }

    const screenQuestion = new FakeScreenService()
    const ctx1 = setup({ dictation, screen: screenQuestion })
    ctx1.transcriber.finalText = 'is there any message from kay null or my email on my screen'
    await completeTurn(ctx1)
    expect(ctx1.actionClient.screenInputs).toEqual([
      {
        question: 'is there any message from Kanuel or faiz@company.com on my screen',
        imageBase64: SCREEN_FRAME.imageBase64,
        marked: false
      }
    ])
    ctx1.controller.dispose()

    const markedScreen = new FakeScreenService()
    markedScreen.turn = { marked: true, frame: SCREEN_FRAME, error: null }
    const ctx2 = setup({ dictation, screen: markedScreen })
    ctx2.transcriber.finalText = 'explain kay null using my email'
    await completeTurn(ctx2)
    expect(ctx2.actionClient.screenInputs).toEqual([
      {
        question: 'explain Kanuel using faiz@company.com',
        imageBase64: SCREEN_FRAME.imageBase64,
        marked: true
      }
    ])
    ctx2.controller.dispose()
  })

  it('preserves [img 1] gesture markers on both actionTranscript and displayTranscript when a shortcut expands', async () => {
    const dictation: DictationSettings = {
      ...DEFAULT_DICTATION_SETTINGS,
      polishStyle: 'light',
      spellingEntries: [{ id: 's1', text: 'Kanuel', description: 'kay null' }],
      replacementEntries: [{ id: 'r1', title: 'my email', content: 'faiz@company.com' }]
    }
    const screen = new FakeScreenService()
    screen.turn = {
      marked: true,
      frame: SCREEN_FRAME,
      error: null,
      gestureShots: [
        {
          badge: 1,
          appName: 'VS Code',
          windowTitle: 'App.tsx',
          data: new Uint8Array([0xff, 0xd8, 0xff, 1]),
          thumbDataUrl: 'data:image/jpeg;base64,thumb1',
          voicedMsAtCapture: 500,
          capturedAtMs: 1500
        }
      ],
      speech: { startedAtMs: 1000, endedAtMs: 2000, totalVoicedMs: 1000 }
    }
    const ctx = setup({
      dictation,
      screen,
      polishLlm: {
        async polish() {
          return 'Look at this and send faiz@company.com to Kanuel.'
        }
      }
    })
    ctx.transcriber.finalText = 'look at this and send my email to kay null'
    await completeTurn(ctx)

    expect(ctx.actionClient.transcripts[0]).toContain('[img 1]')
    expect(ctx.actionClient.transcripts[0]).toContain('faiz@company.com')
    expect(ctx.actionClient.transcripts[0]).toContain('Kanuel')
    const display = ctx.presenter.states.at(-1)?.transcript ?? ''
    expect(display).toContain('[img 1]')
    expect(display).toContain('faiz@company.com')
    expect(display).toContain('Kanuel')
    ctx.controller.dispose()
  })

  it('finalizes on release, runs the action, and hides after the result', async () => {
    const { presenter, controller, actionClient } = setup()
    controller.start()
    controller.pushAudio(speech(1), 16_000)

    controller.stop()
    expect(presenter.stops).toBe(1)
    expect(presenter.states.at(-1)?.phase).toBe('processing')

    controller.audioEnded()
    await vi.advanceTimersByTimeAsync(0)

    expect(actionClient.transcripts).toEqual(['open notepad'])
    expect(presenter.states.at(-1)).toEqual({
      phase: 'result',
      transcript: 'Open notepad',
      message: 'Opening Notepad.'
    })
    expect(presenter.hidden).toBe(0)

    await vi.advanceTimersByTimeAsync(2_000)
    expect(presenter.hidden).toBe(1)
  })

  it('waits for an explicit end signal but finalizes on the fallback timer', async () => {
    const { presenter, controller, actionClient } = setup()
    controller.start()
    controller.pushAudio(speech(1), 16_000)
    controller.stop()

    await vi.advanceTimersByTimeAsync(699)
    expect(actionClient.transcripts).toEqual([])

    await vi.advanceTimersByTimeAsync(1)
    expect(actionClient.transcripts).toEqual(['open notepad'])
    expect(presenter.states.at(-1)?.phase).toBe('result')
  })

  it('pastes typed text into the focused app', async () => {
    const { controller, actionClient, paste } = setup()
    actionClient.response = {
      status: 'ok',
      action: 'type',
      message: 'Typing that into the focused app.',
      text: 'hello world',
      dryRun: true
    }
    controller.start()
    controller.pushAudio(speech(1), 16_000)
    controller.stop()
    controller.audioEnded()

    await vi.advanceTimersByTimeAsync(0)

    expect(paste.pasted).toEqual(['hello world'])
  })

  it('shows the unhandled message as a result rather than an error', async () => {
    const { presenter, controller, actionClient } = setup()
    actionClient.response = {
      status: 'unhandled',
      action: 'none',
      message: 'I did not catch a command.',
      dryRun: true
    }
    controller.start()
    controller.pushAudio(speech(1), 16_000)
    controller.stop()
    controller.audioEnded()

    await vi.advanceTimersByTimeAsync(0)

    expect(presenter.states.at(-1)).toEqual({
      phase: 'result',
      transcript: 'Open notepad',
      message: 'I did not catch a command.'
    })
  })

  it('shows a tool error as an error rather than a successful result', async () => {
    const { presenter, controller, actionClient } = setup()
    actionClient.response = {
      status: 'error',
      action: 'search_files',
      message: 'Windows Search is not available on this PC.',
      dryRun: true
    }
    controller.start()
    controller.pushAudio(speech(1), 16_000)
    controller.stop()
    controller.audioEnded()

    await vi.advanceTimersByTimeAsync(0)

    expect(presenter.states.at(-1)).toEqual({
      phase: 'error',
      transcript: 'Open notepad',
      message: 'Windows Search is not available on this PC.'
    })
  })

  it('speaks the spoken response of an error result', async () => {
    const { presenter, controller, actionClient } = setup()
    actionClient.response = {
      status: 'error',
      action: 'open_app',
      message: 'Notion is not installed on this PC.',
      spokenResponse: 'Notion is not installed on this PC.',
      dryRun: false
    }
    controller.start()
    controller.pushAudio(speech(1), 16_000)
    controller.stop()
    controller.audioEnded()

    await vi.advanceTimersByTimeAsync(0)

    const state = presenter.payloads.at(-1)
    expect(state?.phase).toBe('error')
    expect(state?.spoken).toBe('Notion is not installed on this PC.')
  })

  it('falls back to the error message when no spoken response is given', async () => {
    const { presenter, controller, actionClient } = setup()
    actionClient.response = {
      status: 'error',
      action: 'open_app',
      message: 'Notion is not installed on this PC.',
      dryRun: false
    }
    controller.start()
    controller.pushAudio(speech(1), 16_000)
    controller.stop()
    controller.audioEnded()

    await vi.advanceTimersByTimeAsync(0)

    expect(presenter.payloads.at(-1)?.spoken).toBe(
      'Notion is not installed on this PC.'
    )
  })

  it('speaks failures raised before a response', async () => {
    const { presenter, controller, actionClient } = setup()
    actionClient.act = async () => {
      throw new Error('backend offline')
    }
    controller.start()
    controller.pushAudio(speech(1), 16_000)
    controller.stop()
    controller.audioEnded()

    await vi.advanceTimersByTimeAsync(0)

    expect(presenter.payloads.at(-1)?.phase).toBe('error')
    expect(presenter.payloads.at(-1)?.spoken).toBe('The request was interrupted. Please try again.')
  })

  it('waits for error speech before hiding', async () => {
    const { presenter, controller, actionClient } = setup()
    actionClient.response = {
      status: 'error',
      action: 'open_app',
      message: 'Notion is not installed on this PC.',
      spokenResponse: 'Notion is not installed on this PC.',
      dryRun: false
    }
    controller.start()
    controller.pushAudio(speech(1), 16_000)
    controller.stop()
    controller.audioEnded()

    await vi.advanceTimersByTimeAsync(0)

    controller.setSpeechActive(true)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(presenter.hidden).toBe(0)

    controller.setSpeechActive(false)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(presenter.hidden).toBe(1)
  })

  it('cancels the stream without acting', async () => {
    const { presenter, controller, actionClient, transcriber } = setup()
    controller.start()
    controller.pushAudio(speech(1), 16_000)

    controller.cancel()
    await vi.advanceTimersByTimeAsync(5_000)

    expect(transcriber.cancels).toBe(1)
    expect(presenter.cancels).toBe(1)
    expect(presenter.hidden).toBe(1)
    expect(actionClient.transcripts).toEqual([])
  })

  it('dismisses a result and lets a new turn start', async () => {
    const { presenter, controller } = setup()
    controller.start()
    controller.pushAudio(speech(1), 16_000)
    controller.stop()
    controller.audioEnded()
    await vi.advanceTimersByTimeAsync(0)

    controller.start()
    expect(presenter.startIds).toEqual([1, 2])
    expect(presenter.states.at(-1)?.phase).toBe('listening')

    await vi.advanceTimersByTimeAsync(2_000)
    expect(presenter.hidden).toBe(0)
  })

  it('reports empty audio as a no-signal mic notice without TTS or auto-hide', async () => {
    const { presenter, controller, actionClient, transcriber } = setup()
    controller.start()
    controller.stop()
    controller.audioEnded()

    await vi.advanceTimersByTimeAsync(0)

    expect(actionClient.transcripts).toEqual([])
    expect(transcriber.cancels).toBe(1)
    expect(presenter.states.at(-1)?.phase).toBe('error')
    expect(presenter.payloads.at(-1)).toMatchObject({
      message: "I couldn't hear you",
      spoken: '',
      micFailureReason: 'no-signal'
    })

    await vi.advanceTimersByTimeAsync(10_000)
    expect(presenter.hidden).toBe(0)
  })

  it('reports strictly all-zero audio >= 16,000 samples as a no-signal mic notice and skips ASR', async () => {
    const { presenter, controller, actionClient, transcriber } = setup()
    controller.start()
    controller.pushAudio(new Float32Array(16_000), 16_000)
    controller.stop()
    controller.audioEnded()

    await vi.advanceTimersByTimeAsync(0)

    expect(actionClient.transcripts).toEqual([])
    expect(transcriber.finishCalls).toBe(0)
    expect(transcriber.cancels).toBe(1)
    expect(presenter.payloads.at(-1)).toMatchObject({
      phase: 'error',
      message: "I couldn't hear you",
      spoken: '',
      micFailureReason: 'no-signal'
    })

    await vi.advanceTimersByTimeAsync(10_000)
    expect(presenter.hidden).toBe(0)
  })

  it('reports an empty final transcript as a no-signal mic notice without TTS or auto-hide instead of acting', async () => {
    const { presenter, controller, transcriber, actionClient } = setup()
    transcriber.partialText = ''
    transcriber.finalText = ''
    controller.start()
    controller.pushAudio(speech(1), 16_000)
    controller.stop()
    controller.audioEnded()

    await vi.advanceTimersByTimeAsync(0)

    expect(actionClient.transcripts).toEqual([])
    expect(presenter.states.at(-1)?.phase).toBe('error')
    expect(presenter.payloads.at(-1)).toMatchObject({
      message: "I couldn't hear you",
      spoken: '',
      micFailureReason: 'no-signal'
    })

    await vi.advanceTimersByTimeAsync(10_000)
    expect(presenter.hidden).toBe(0)
  })

  it('clears micFailureReason when a new turn starts or history is restored', async () => {
    const { presenter, controller } = setup()
    controller.start()
    controller.stop()
    controller.audioEnded()
    await vi.advanceTimersByTimeAsync(0)
    expect(presenter.payloads.at(-1)?.micFailureReason).toBe('no-signal')

    controller.restoreHistory('prev prompt', 'prev reply')
    expect(presenter.payloads.at(-1)?.micFailureReason ?? null).toBeNull()

    controller.start()
    expect(presenter.payloads.at(-1)?.micFailureReason ?? null).toBeNull()
  })

  it('classifies audioError on the notch without TTS/auto-hide, and routes dictation audioError to pill mic notice', async () => {
    const pill = {
      startRecording: vi.fn(),
      setHandsFree: vi.fn(),
      updateTargetApp: vi.fn(),
      setAudioLevel: vi.fn(),
      startTranscribing: vi.fn(),
      showSuccess: vi.fn(),
      showError: vi.fn(),
      showMicNotice: vi.fn(),
      clearMicNotice: vi.fn(),
      cancel: vi.fn()
    }
    let dictationState: 'idle' | 'recording' = 'idle'
    const dictationCoordinator = {
      getState: () => dictationState,
      getPillController: () => pill,
      cancel: vi.fn(async () => {
        dictationState = 'idle'
        pill.cancel()
      })
    }
    const { presenter, controller } = setup({
      dictationCoordinator: dictationCoordinator as unknown as ConstructorParameters<
        typeof NotchController
      >[0]['dictationCoordinator']
    })

    controller.start()
    controller.audioError('NotAllowedError: Permission denied')
    expect(presenter.payloads.at(-1)).toMatchObject({
      phase: 'error',
      message: 'Allow microphone access',
      spoken: '',
      micFailureReason: 'permission-denied'
    })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(presenter.hidden).toBe(0)

    presenter.payloads.length = 0
    dictationState = 'recording'
    controller.audioError('NotFoundError: Requested device not found')
    expect(presenter.payloads).toEqual([])
    expect(dictationCoordinator.cancel).toHaveBeenCalledWith({ skipSound: true })
    expect(pill.showMicNotice).toHaveBeenCalledWith('device-missing')
  })

  it('reports transcription failures as an error', async () => {
    const { presenter, controller, transcriber } = setup()
    transcriber.throwOnFinal = new Error('model crashed')
    controller.start()
    controller.pushAudio(speech(1), 16_000)
    controller.stop()
    controller.audioEnded()

    await vi.advanceTimersByTimeAsync(0)

    expect(presenter.states.at(-1)).toEqual({
      phase: 'error',
      transcript: null,
      message: 'Transcription failed: model crashed'
    })
  })

  it('reports action failures as an error', async () => {
    const { presenter, controller, actionClient } = setup()
    actionClient.act = async () => {
      throw new Error('Action request failed (503): internal diagnostic')
    }
    controller.start()
    controller.pushAudio(speech(1), 16_000)
    controller.stop()
    controller.audioEnded()

    await vi.advanceTimersByTimeAsync(0)

    expect(presenter.states.at(-1)?.phase).toBe('error')
    expect(presenter.states.at(-1)?.message).toBe('The server is temporarily unavailable. Please try again.')
  })

  it('reports a missing transcriber without hanging', async () => {
    const presenter = new FakePresenter()
    const controller = new NotchController({
      presenter,
      getTranscriber: () => null,
      actionClient: new FakeActionClient(),
      paste: new FakePaste(),
      fileService: new FakeFileService(),
      now: () => 1_000
    })
    controller.start()
    controller.pushAudio(speech(1), 16_000)
    controller.stop()
    controller.audioEnded()

    await vi.advanceTimersByTimeAsync(0)

    expect(presenter.states.at(-1)).toEqual({
      phase: 'error',
      transcript: null,
      message: 'Speech recognition is not ready yet.'
    })
  })
})

describe('NotchController file results', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('emits display-only rows with stable ids and a shared-folder label', async () => {
    const context = setup()
    const first = fileResult('return.pdf', { sizeBytes: 2_048 })
    const second = fileResult('summary.docx', { sizeBytes: 5 * 1_024 })
    await runFileSearch(context, [first, second])

    const state = context.presenter.payloads.at(-1)
    expect(state?.phase).toBe('result')
    expect(state?.results).toEqual([
      {
        id: 1,
        name: 'return.pdf',
        kind: 'file',
        extension: '.pdf',
        sizeBytes: 2_048,
        modified: first.modified,
        thumbnail: null
      },
      {
        id: 2,
        name: 'summary.docx',
        kind: 'file',
        extension: '.docx',
        sizeBytes: 5 * 1_024,
        modified: second.modified,
        thumbnail: null
      }
    ])
    expect(state?.resultsLabel).toBe('2025 Tax Returns — 2 items')
    expect(state?.resultsMeta).toEqual({
      folderName: '2025 Tax Returns',
      folderId: 1,
      totalCount: 2
    })
    expect(state?.results?.some((row) => 'path' in row)).toBe(false)
    expect(JSON.stringify(state?.results)).not.toContain(TAX_DIR)

    context.controller.dispose()
  })

  it('does not invent a size when the search result has none', async () => {
    const context = setup()
    await runFileSearch(context, [fileResult('return.pdf', { sizeBytes: null })])

    expect(context.presenter.payloads.at(-1)?.results?.[0]?.sizeBytes).toBeNull()
    context.controller.dispose()
  })

  it('labels results from different folders as plain count', async () => {
    const context = setup()
    await runFileSearch(context, [
      fileResult('return.pdf'),
      fileResult('budget.xlsx', { dir: resolve('KestrelTests', 'Finance') })
    ])

    expect(context.presenter.payloads.at(-1)?.resultsLabel).toBe('2 items')
    expect(context.presenter.payloads.at(-1)?.resultsMeta).toEqual({
      folderName: null,
      folderId: null,
      totalCount: 2
    })
    context.controller.dispose()
  })

  it('opens the real path for a valid row id and dismisses the card', async () => {
    const context = setup()
    const first = fileResult('return.pdf')
    const second = fileResult('summary.docx')
    await runFileSearch(context, [first, second])

    await expect(context.controller.openResult(2)).resolves.toEqual({ ok: true })

    expect(context.files.opened).toEqual([second.path])
    expect(context.files.revealed).toEqual([])
    expect(context.presenter.hidden).toBe(1)
    await expect(context.controller.openResult(2)).resolves.toMatchObject({ ok: false })
  })

  it('reveals risky file types instead of launching them', async () => {
    const context = setup()
    const setupFile = fileResult('Install Kestrel.EXE')
    await runFileSearch(context, [setupFile])

    await expect(context.controller.openResult(1)).resolves.toEqual({ ok: true })

    expect(context.files.revealed).toEqual([setupFile.path])
    expect(context.files.opened).toEqual([])
  })

  it('rejects an unknown result id without opening anything', async () => {
    const context = setup()
    await runFileSearch(context, [fileResult('return.pdf')])

    const result = await context.controller.openResult(99)

    expect(result.ok).toBe(false)
    expect(result.message).toMatch(/no longer available/i)
    expect(context.files.opened).toEqual([])
    expect(context.files.revealed).toEqual([])
    expect(context.presenter.hidden).toBe(0)

    context.controller.dispose()
  })

  it('rejects a file that disappeared before the click', async () => {
    const context = setup()
    const file = fileResult('return.pdf')
    await runFileSearch(context, [file])
    context.files.files.delete(file.path)

    const result = await context.controller.openResult(1)

    expect(result.ok).toBe(false)
    expect(result.message).toContain('return.pdf')
    expect(context.files.opened).toEqual([])
    expect(context.presenter.hidden).toBe(0)

    context.controller.dispose()
  })

  it('keeps the card and reports an honest error when the opener fails', async () => {
    const context = setup()
    await runFileSearch(context, [fileResult('return.pdf')])
    context.files.openError = 'No application is associated with this file.'

    await expect(context.controller.openResult(1)).resolves.toEqual({
      ok: false,
      message: 'No application is associated with this file.'
    })
    expect(context.presenter.hidden).toBe(0)

    context.files.openError = null
    await expect(context.controller.openResult(1)).resolves.toEqual({ ok: true })
  })

  it('clears the allowlist when a new turn starts', async () => {
    const context = setup()
    await runFileSearch(context, [fileResult('return.pdf')])

    context.controller.start()

    expect(context.presenter.payloads.at(-1)?.results).toBeNull()
    await expect(context.controller.openResult(1)).resolves.toMatchObject({ ok: false })
    expect(context.files.opened).toEqual([])

    context.controller.dispose()
  })

  it('clears the allowlist on cancel', async () => {
    const context = setup()
    await runFileSearch(context, [fileResult('return.pdf')])

    context.controller.cancel()

    await expect(context.controller.openResult(1)).resolves.toMatchObject({ ok: false })
    expect(context.files.opened).toEqual([])
  })

  it('clears the allowlist when the card is dismissed', async () => {
    const context = setup()
    await runFileSearch(context, [fileResult('return.pdf')])

    context.controller.dismissResults()

    expect(context.presenter.hidden).toBe(1)
    await expect(context.controller.openResult(1)).resolves.toMatchObject({ ok: false })
    expect(context.files.opened).toEqual([])
  })

  it('does not auto-hide file results after two seconds', async () => {
    const context = setup()
    await runFileSearch(context, [fileResult('return.pdf')])

    await vi.advanceTimersByTimeAsync(2_000)
    expect(context.presenter.hidden).toBe(0)

    await vi.advanceTimersByTimeAsync(117_999)
    expect(context.presenter.hidden).toBe(0)

    await vi.advanceTimersByTimeAsync(1)
    expect(context.presenter.hidden).toBe(1)
    await expect(context.controller.openResult(1)).resolves.toMatchObject({ ok: false })
  })

  it('filters results that are missing or not absolute before showing them', async () => {
    const context = setup()
    const present = fileResult('present.pdf')
    const gone = fileResult('gone.pdf')
    context.files.files.add(present.path)

    await runFileSearch(
      context,
      [
        present,
        gone,
        { ...fileResult('relative.pdf'), path: 'relative.pdf' }
      ],
      { register: false }
    )

    const state = context.presenter.payloads.at(-1)
    expect(state?.results?.map((row) => row.name)).toEqual(['present.pdf'])
    expect(state?.resultsLabel).toBe('2025 Tax Returns — 1 item')
  })

  it('shows an honest empty state that stays on screen', async () => {
    const context = setup()
    await runFileSearch(context, [])

    const state = context.presenter.payloads.at(-1)
    expect(state?.results).toEqual([])
    expect(state?.resultsLabel).toBe('0 items')
    expect(state?.resultsMeta).toEqual({
      folderName: null,
      folderId: null,
      totalCount: 0
    })

    await vi.advanceTimersByTimeAsync(2_000)
    expect(context.presenter.hidden).toBe(0)

    context.controller.dispose()
  })

  it('handles list_folder responses with folders + files, truncated counts, progressive thumbnails, and stale revision guards', async () => {
    const context = setup()
    const subFolder = fileResult('Receipts', { kind: 'folder' })
    const pdf1 = fileResult('return.pdf')
    const pdf2 = fileResult('w2.pdf')
    context.files.dirs.add(TAX_DIR)
    context.files.dirs.add(subFolder.path)
    context.files.files.add(pdf1.path)
    context.files.files.add(pdf2.path)

    let inFlight = 0
    let maxConcurrent = 0
    let releaseThumbs!: () => void
    const thumbGate = new Promise<void>((resolve) => {
      releaseThumbs = resolve
    })
    context.files.thumbnailImpl = async (targetPath, kind) => {
      inFlight += 1
      maxConcurrent = Math.max(maxConcurrent, inFlight)
      await thumbGate
      inFlight -= 1
      return `data:image/png;base64,${kind}:${targetPath.length}`
    }

    await runTurn(context, {
      status: 'ok',
      action: 'list_folder',
      folder: TAX_DIR,
      totalCount: 25,
      message: "I've displayed the 25 items in your 2025 Tax Returns folder on screen.",
      results: [subFolder, pdf1, pdf2]
    })

    const initialState = context.presenter.payloads.at(-1)
    expect(initialState?.resultsLabel).toBe('2025 Tax Returns — 3 of 25 items')
    expect(initialState?.resultsMeta).toEqual({
      folderName: '2025 Tax Returns',
      folderId: 1,
      totalCount: 25
    })
    expect(initialState?.results).toEqual([
      {
        id: 1,
        name: 'Receipts',
        kind: 'folder',
        extension: null,
        sizeBytes: null,
        modified: subFolder.modified,
        thumbnail: null
      },
      {
        id: 2,
        name: 'return.pdf',
        kind: 'file',
        extension: '.pdf',
        sizeBytes: 1_024,
        modified: pdf1.modified,
        thumbnail: null
      },
      {
        id: 3,
        name: 'w2.pdf',
        kind: 'file',
        extension: '.pdf',
        sizeBytes: 1_024,
        modified: pdf2.modified,
        thumbnail: null
      }
    ])

    // Release thumbnails and verify bounded concurrency + re-emission with spoken: null
    releaseThumbs()
    for (let i = 0; i < 20; i += 1) {
      await Promise.resolve()
    }
    await vi.advanceTimersByTimeAsync(0)
    expect(maxConcurrent).toBeGreaterThan(0)
    expect(maxConcurrent).toBeLessThanOrEqual(4)
    const enrichedState = context.presenter.payloads.at(-1)
    expect(enrichedState?.results?.[0]?.thumbnail).toContain('folder:')
    expect(enrichedState?.results?.[1]?.thumbnail).toContain('file:')
    expect(enrichedState?.spoken).toBeNull()

    // Now test stale revision guard: dismiss before thumbnails finish -> no late clobber
    let resolveStale!: (value: string | null) => void
    context.files.thumbnailImpl = () =>
      new Promise<string | null>((resolve) => {
        resolveStale = resolve
      })
    await runTurn(context, {
      status: 'ok',
      action: 'list_folder',
      folder: TAX_DIR,
      totalCount: 1,
      message: 'Displayed.',
      results: [subFolder]
    })
    const payloadsBeforeDismiss = context.presenter.payloads.length
    context.controller.dismissResults()
    resolveStale('data:image/png;base64,STALE')
    await vi.advanceTimersByTimeAsync(0)
    expect(context.presenter.payloads).toHaveLength(payloadsBeforeDismiss)
  })

  it('supports browseFolder, openFolder across navStack, folder openResult, and showContextMenu', async () => {
    const context = setup()
    const subFolder = fileResult('Receipts', { kind: 'folder' })
    const topFile = fileResult('summary.txt')
    const nestedFile = fileResult('uber.pdf', { dir: subFolder.path })

    context.files.dirs.add(TAX_DIR)
    context.files.dirs.add(subFolder.path)
    context.files.files.add(topFile.path)
    context.files.files.add(nestedFile.path)
    context.files.folders.set(subFolder.path, {
      path: subFolder.path,
      totalCount: 1,
      entries: [nestedFile]
    })

    await runTurn(context, {
      status: 'ok',
      action: 'list_folder',
      folder: TAX_DIR,
      totalCount: 2,
      message: 'Displayed.',
      results: [subFolder, topFile]
    })

    const topMeta = context.presenter.payloads.at(-1)?.resultsMeta!
    expect(topMeta.folderId).toBe(1)

    const ctrl = context.controller as unknown as {
      browseFolder: (id: number) => Promise<{
        ok: boolean
        message?: string
        results?: Array<{ id: number; name: string; kind?: string; thumbnail?: string | null }>
        resultsLabel?: string
        resultsMeta?: { folderName: string | null; folderId: number | null; totalCount: number } | null
      }>
      openFolder: (folderId?: number | null) => Promise<NotchOpenResult>
      showContextMenu: (id: number) => void
    }

    // Cannot browse a regular file or unknown id
    expect(await ctrl.browseFolder(2)).toMatchObject({ ok: false })
    expect(await ctrl.browseFolder(99)).toMatchObject({ ok: false })

    // Browsing into Receipts succeeds, strips paths, keeps parent folderId valid for < Back + openFolder
    const browsed = await ctrl.browseFolder(1)
    expect(browsed.ok).toBe(true)
    expect(browsed.resultsLabel).toBe('Receipts — 1 item')
    expect(browsed.resultsMeta).toEqual({
      folderName: 'Receipts',
      folderId: 2,
      totalCount: 1
    })
    expect(browsed.results).toHaveLength(1)
    expect(browsed.results?.[0]).toMatchObject({
      name: 'uber.pdf',
      kind: 'file',
      extension: '.pdf',
      thumbnail: null
    })
    expect(JSON.stringify(browsed)).not.toContain(subFolder.path)

    // Context menu delegates to fileService.showContextMenu and onOpen invokes openResult
    const nestedId = browsed.results![0].id
    ctrl.showContextMenu(nestedId)
    expect(context.files.contextMenuCalls).toHaveLength(1)
    expect(context.files.contextMenuCalls[0]).toMatchObject({
      path: nestedFile.path,
      kind: 'file'
    })

    // Parent folderId from navStack still resolves for openFolder
    expect(await ctrl.openFolder(topMeta.folderId)).toEqual({ ok: true })
    expect(context.files.opened).toEqual([TAX_DIR])

    // Calling openResult on a folder opens it directly in Explorer (without reveal)
    await runTurn(context, {
      status: 'ok',
      action: 'search_files',
      message: 'Found 1.',
      results: [subFolder]
    })
    await expect(context.controller.openResult(1)).resolves.toEqual({ ok: true })
    expect(context.files.opened).toEqual([TAX_DIR, subFolder.path])
    expect(context.files.revealed).toEqual([])
  })

  it('keeps the short timeout for non-file results', async () => {
    const context = setup()
    context.controller.start()
    context.controller.pushAudio(speech(1), 16_000)
    context.controller.stop()
    context.controller.audioEnded()
    await vi.advanceTimersByTimeAsync(0)

    expect(context.presenter.payloads.at(-1)?.results).toBeNull()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(context.presenter.hidden).toBe(1)
  })
})

describe('NotchController write decisions', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('asks for approval on a pending delete and never auto-hides it', async () => {
    const context = setup()
    await runTurn(context, PENDING_DELETE)

    const state = context.presenter.payloads.at(-1)
    expect(state?.phase).toBe('result')
    expect(state?.message).toBe('Delete "report.pdf"? Approval needed.')
    expect(state?.decision).toEqual({
      kind: 'confirm',
      planId: 'plan-1',
      target: join(TAX_DIR, 'report.pdf'),
      busy: false
    })

    await vi.advanceTimersByTimeAsync(120_000)
    expect(context.presenter.hidden).toBe(0)

    context.controller.dispose()
  })

  it('runs the delete when the user confirms, then hides', async () => {
    const context = setup()
    await runTurn(context, PENDING_DELETE)
    context.actionClient.confirmResponse = {
      status: 'ok',
      action: 'delete_file',
      message: 'Moved "report.pdf" to the Recycle Bin.',
      dryRun: false
    }

    await context.controller.decide('confirm')

    expect(context.actionClient.confirmations).toEqual([
      { planId: 'plan-1', approved: true }
    ])
    expect(context.actionClient.undos).toEqual([])
    const state = context.presenter.payloads.at(-1)
    expect(state?.decision).toBeNull()
    expect(state?.message).toContain('Recycle Bin')

    await vi.advanceTimersByTimeAsync(2_000)
    expect(context.presenter.hidden).toBe(1)
  })

  it('keeps the file when the user cancels', async () => {
    const context = setup()
    await runTurn(context, PENDING_DELETE)
    context.actionClient.confirmResponse = {
      status: 'cancelled',
      action: 'none',
      message: "Okay, I've cancelled that.",
      dryRun: false
    }

    await context.controller.decide('cancel')

    expect(context.actionClient.confirmations).toEqual([
      { planId: 'plan-1', approved: false }
    ])
    expect(context.presenter.payloads.at(-1)?.decision).toBeNull()
    expect(context.presenter.payloads.at(-1)).toMatchObject({
      message: "Okay, I've cancelled that.",
      spoken: "Okay, I've cancelled that."
    })
  })

  it('keeps a confirmed action silent when its response explicitly disables speech', async () => {
    const context = setup()
    await runTurn(context, { ...PENDING_DELETE, action: 'create_prompt', message: 'Create prompt?' })
    context.actionClient.confirmResponse = {
      status: 'ok',
      action: 'create_prompt',
      message: 'Prompt staged.',
      promptId: 'prompt-1',
      prompt: 'Review this function',
      spokenResponse: null,
      dryRun: false
    }
    await context.controller.decide('confirm')
    expect(context.presenter.payloads.at(-1)).toMatchObject({ message: 'Prompt staged.', spoken: null })
  })

  it('offers an undo after a create and never auto-hides it', async () => {
    const context = setup()
    await runTurn(context, CREATED_FILE)

    const state = context.presenter.payloads.at(-1)
    expect(state?.message).toContain('notes.txt')
    expect(state?.decision).toEqual({
      kind: 'undo',
      planId: 'plan-2',
      target: join(TAX_DIR, 'notes.txt'),
      busy: false
    })

    await vi.advanceTimersByTimeAsync(120_000)
    expect(context.presenter.hidden).toBe(0)

    context.controller.dispose()
  })

  it('runs the undo when the user clicks it', async () => {
    const context = setup()
    await runTurn(context, CREATED_FILE)
    context.actionClient.undoResponse = {
      status: 'ok',
      action: 'undo',
      message: 'Removed "notes.txt".',
      dryRun: false
    }

    await context.controller.decide('undo')

    expect(context.actionClient.undos).toEqual(['plan-2'])
    expect(context.actionClient.confirmations).toEqual([])
    expect(context.presenter.payloads.at(-1)?.decision).toBeNull()
    expect(context.presenter.payloads.at(-1)?.message).toContain('Removed')

    await vi.advanceTimersByTimeAsync(2_000)
    expect(context.presenter.hidden).toBe(1)
  })

  it('shows a busy decision while the choice is in flight', async () => {
    const context = setup()
    await runTurn(context, PENDING_DELETE)
    context.actionClient.holdNext = true

    const running = context.controller.decide('confirm')
    await vi.advanceTimersByTimeAsync(0)

    expect(context.presenter.payloads.at(-1)?.decision?.busy).toBe(true)
    await context.controller.decide('confirm')
    expect(context.actionClient.confirmations).toHaveLength(1)

    context.actionClient.releaseHeld({
      status: 'ok',
      action: 'delete_file',
      message: 'Moved "report.pdf" to the Recycle Bin.',
      dryRun: false
    })
    await running

    expect(context.presenter.payloads.at(-1)?.decision).toBeNull()
  })

  it('ignores an action that does not belong to the card', async () => {
    const context = setup()
    await runTurn(context, PENDING_DELETE)

    await context.controller.decide('undo')

    expect(context.actionClient.confirmations).toEqual([])
    expect(context.actionClient.undos).toEqual([])
    expect(context.presenter.payloads.at(-1)?.decision?.kind).toBe('confirm')
  })

  it('leaves no decision on a plain result', async () => {
    const context = setup()
    await runTurn(context, {
      status: 'ok',
      action: 'open_app',
      message: 'Opening Notepad.',
      dryRun: true
    })

    expect(context.presenter.payloads.at(-1)?.decision).toBeNull()
  })

  it('clears the decision when a new turn starts', async () => {
    const context = setup()
    await runTurn(context, PENDING_DELETE)
    expect(context.presenter.payloads.at(-1)?.decision).not.toBeNull()

    context.controller.start()

    expect(context.presenter.payloads.at(-1)?.decision).toBeNull()
    context.controller.dispose()
  })

  it('dismisses a decision card without touching the backend', async () => {
    const context = setup()
    await runTurn(context, PENDING_DELETE)

    context.controller.dismissResults()

    expect(context.presenter.hidden).toBe(1)
    expect(context.actionClient.confirmations).toEqual([])
    expect(context.actionClient.undos).toEqual([])

    // The controller forgot the card: a stray click can no longer act on it.
    await context.controller.decide('confirm')
    expect(context.actionClient.confirmations).toEqual([])
  })

  it('closes the approval card and warns against retrying an unverified action', async () => {
    const context = setup()
    await runTurn(context, PENDING_DELETE)
    context.actionClient.failDecision = new Error('backend offline')

    await context.controller.decide('confirm')

    const state = context.presenter.payloads.at(-1)
    expect(state?.decision).toBeNull()
    expect(state?.message).toBe(
      "I couldn't verify whether that action completed. Check the app before trying again."
    )
    expect(state?.spoken).toBe(state?.message)
    await context.controller.decide('confirm')
    expect(context.actionClient.confirmations).toHaveLength(1)
  })

  it.each([
    ['cancel', 'backend offline', 'That action was cancelled.'],
    [
      'confirm',
      'Action request failed (404): Unknown or expired plan.',
      'That action did not run because its confirmation could not be delivered. Please try again.'
    ]
  ] as const)('settles a failed %s handoff without leaving a retry card', async (choice, error, message) => {
    const context = setup()
    await runTurn(context, PENDING_DELETE)
    context.actionClient.failDecision = new Error(error)
    await context.controller.decide(choice)
    expect(context.presenter.payloads.at(-1)).toMatchObject({ decision: null, message, spoken: message })
  })

  it('clears the card and speaks when the confirmed action returns an error', async () => {
    const context = setup()
    await runTurn(context, PENDING_DELETE)
    context.actionClient.confirmResponse = {
      status: 'error',
      action: 'create a Google Drive file',
      message: 'I couldn\'t find a folder called "My Drive".',
      spokenResponse: 'I couldn\'t find a folder called "My Drive".',
      dryRun: false
    }

    await context.controller.decide('confirm')

    const state = context.presenter.payloads.at(-1)
    expect(state?.phase).toBe('error')
    expect(state?.decision).toBeNull()
    expect(state?.message).toContain('My Drive')
    expect(state?.spoken).toContain('My Drive')
  })
})

describe('NotchController screen questions', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('presents the full screen answer and speaks the short version', async () => {
    const screen = new FakeScreenService()
    const context = setup({ screen })
    context.transcriber.finalText = 'what is this?'
    vi.spyOn(context.actionClient, 'askScreen').mockResolvedValue({
      answer: 'Full details.',
      spokenResponse: 'Quick answer.'
    })
    await completeTurn(context)
    expect(context.presenter.payloads.at(-1)).toMatchObject({
      message: 'Full details.',
      spoken: 'Quick answer.'
    })
  })

  it('asks the vision endpoint for a marked hold and skips /act', async () => {
    const screen = new FakeScreenService()
    screen.turn = { marked: true, frame: SCREEN_FRAME, error: null }
    const context = setup({ screen })
    context.transcriber.finalText = 'what does this error mean?'

    await completeTurn(context)

    expect(context.actionClient.transcripts).toEqual([])
    expect(context.actionClient.screenInputs).toEqual([
      {
        question: 'what does this error mean?',
        imageBase64: SCREEN_FRAME.imageBase64,
        marked: true
      }
    ])
    expect(screen.begins).toBe(1)
    expect(screen.finishes).toBe(1)
    expect(screen.captures).toBe(0)

    const acting = context.presenter.payloads.find((payload) => payload.phase === 'acting')
    expect(acting?.message).toBe('Reading your screen…')
    expect(acting?.spoken).toBeNull()

    const result = context.presenter.payloads.at(-1)
    expect(result?.phase).toBe('result')
    expect(result?.message).toBe(context.actionClient.screenAnswer)
    expect(result?.spoken).toBe(context.actionClient.screenAnswer)
    expect(result?.transcript).toBe('What does this error mean?')
  })

  it('uses "What is this?" for a marked hold with no speech', async () => {
    const screen = new FakeScreenService()
    screen.turn = { marked: true, frame: SCREEN_FRAME, error: null }
    const context = setup({ screen })
    context.transcriber.partialText = ''
    context.transcriber.finalText = ''

    await completeTurn(context)

    expect(context.actionClient.transcripts).toEqual([])
    expect(context.actionClient.screenInputs).toEqual([
      {
        question: 'What is this?',
        imageBase64: SCREEN_FRAME.imageBase64,
        marked: true
      }
    ])
    expect(context.presenter.payloads.at(-1)?.transcript).toBe('What is this?')
  })

  it('asks with the default question when a circle is drawn without a ready mic', async () => {
    const screen = new FakeScreenService()
    screen.turn = { marked: true, frame: SCREEN_FRAME, error: null }
    const context = setup({ screen })
    context.transcriber.startError = new Error('Speech recognition is not ready yet.')

    await completeTurn(context)

    expect(context.actionClient.transcripts).toEqual([])
    expect(context.actionClient.screenInputs).toEqual([
      {
        question: 'What is this?',
        imageBase64: SCREEN_FRAME.imageBase64,
        marked: true
      }
    ])
    expect(context.presenter.payloads.at(-1)?.phase).toBe('result')
  })

  it('keeps a drawn circle when transcription fails and uses the default question', async () => {
    const screen = new FakeScreenService()
    screen.turn = { marked: true, frame: SCREEN_FRAME, error: null }
    const context = setup({ screen })
    context.transcriber.throwOnFinal = new Error('model crashed')

    await completeTurn(context)

    expect(context.actionClient.screenInputs).toEqual([
      {
        question: 'What is this?',
        imageBase64: SCREEN_FRAME.imageBase64,
        marked: true
      }
    ])
    expect(context.presenter.payloads.at(-1)?.phase).toBe('result')
  })

  it('starts transcription without waiting for a slow screen capture', async () => {
    const screen = new FakeScreenService()
    screen.turn = { marked: true, frame: SCREEN_FRAME, error: null }
    let releaseScreen: () => void = () => undefined
    screen.finishGate = new Promise<void>((resolve) => {
      releaseScreen = resolve
    })
    const context = setup({ screen })
    context.transcriber.finalText = 'what is this?'

    context.controller.start()
    context.controller.pushAudio(speech(1), 16_000)
    context.controller.stop()
    context.controller.audioEnded()
    await vi.advanceTimersByTimeAsync(0)

    expect(context.transcriber.finishCalls).toBe(1)
    expect(context.actionClient.screenInputs).toEqual([])

    releaseScreen()
    await vi.advanceTimersByTimeAsync(0)

    expect(context.actionClient.screenInputs).toHaveLength(1)
    expect(context.actionClient.screenInputs[0].question).toBe('what is this?')
  })

  it.each([
    'what is this?',
    'Summarize this page',
    'What should I reply here?',
    'What does this error mean?'
  ])('captures and asks for an unmarked local screen question without calling /act: %s', async (question) => {
    const screen = new FakeScreenService()
    const context = setup({ screen })
    context.transcriber.finalText = question

    await completeTurn(context)

    expect(context.actionClient.transcripts).toEqual([])
    expect(screen.captures).toBe(1)
    expect(context.actionClient.screenInputs).toEqual([
      {
        question,
        imageBase64: SCREEN_FRAME.imageBase64,
        marked: false
      }
    ])
    expect(context.presenter.payloads.at(-1)?.phase).toBe('result')
  })

  it('leaves normal commands on the existing /act path with no screenshot', async () => {
    const screen = new FakeScreenService()
    const context = setup({ screen })

    await completeTurn(context)

    expect(context.actionClient.transcripts).toEqual(['open notepad'])
    expect(context.actionClient.screenInputs).toEqual([])
    expect(screen.captures).toBe(0)
    expect(context.presenter.payloads.at(-1)?.message).toBe('Opening Notepad.')
  })

  it('retains the marked frame when the planner requests vision after a gesture', async () => {
    const screen = new FakeScreenService()
    screen.turn = {
      marked: true,
      frame: SCREEN_FRAME,
      error: null,
      gestureShots: [{
        badge: 1,
        appName: 'VS Code',
        windowTitle: 'App.tsx',
        data: new Uint8Array([0xff, 0xd8, 0xff, 1]),
        thumbDataUrl: 'data:image/jpeg;base64,thumb1',
        voicedMsAtCapture: 500,
        capturedAtMs: 1500
      }],
      speech: { startedAtMs: 1000, endedAtMs: 2000, totalVoicedMs: 1000 }
    }
    const context = setup({ screen })
    context.transcriber.finalText = 'why is this happening'
    context.actionClient.response = {
      status: 'ok',
      action: 'look_at_screen',
      message: '',
      spokenResponse: null
    }
    await completeTurn(context)
    expect(screen.captures).toBe(0)
    expect(context.actionClient.screenInputs).toEqual([{
      question: 'why is this happening',
      imageBase64: SCREEN_FRAME.imageBase64,
      marked: true
    }])
  })

  it('uses a visible panel reply for an unmarked summary without capturing a new screen', async () => {
    const screen = new FakeScreenService()
    const context = setup({ screen })
    context.controller.restoreHistory('question', 'answer')
    context.transcriber.finalText = 'summarize this'
    await completeTurn(context)
    expect(context.actionClient.actOptions.at(-1)?.panelReply).toBe('answer')
    expect(screen.captures).toBe(0)
    expect(context.actionClient.screenInputs).toHaveLength(0)
  })

  it('prioritizes selected text over a visible reply for an unmarked summary', async () => {
    const screen = new FakeScreenService()
    const context = setup({ screen })
    context.controller.restoreHistory('question', 'answer')
    context.controller.attachSelectedText('selection')
    context.transcriber.finalText = 'summarize this'
    await completeTurn(context)
    const options = context.actionClient.actOptions.at(-1)
    expect(options?.selectedText).toBe('selection')
    expect(options?.panelReply).toBeFalsy()
    expect(screen.captures).toBe(0)
    expect(context.actionClient.screenInputs).toHaveLength(0)
  })

  it('sends both the marked frame and selected text to the planner for a summary', async () => {
    const screen = new FakeScreenService()
    screen.turn = { marked: true, frame: SCREEN_FRAME, error: null }
    const context = setup({ screen })
    context.controller.attachSelectedText('selection')
    context.transcriber.finalText = 'summarize this'
    await completeTurn(context)
    const options = context.actionClient.actOptions.at(-1)
    expect(options?.selectedText).toBe('selection')
    expect(options?.images).toEqual([expect.objectContaining({ imageBase64: SCREEN_FRAME.imageBase64 })])
    expect(context.actionClient.screenInputs).toHaveLength(0)
  })

  it('does not cancel a newer screen turn when an abandoned capture expires', async () => {
    const screen = new FakeScreenService()
    screen.finishGate = new Promise<void>(() => {})
    const context = setup({ screen })
    await completeTurn(context)
    context.controller.cancel()
    context.controller.start()
    const cancels = screen.cancels
    await vi.advanceTimersByTimeAsync(3001)
    expect(screen.cancels).toBe(cancels)
    context.controller.cancel()
  })

  it('uses screen again after the answer panel closes', async () => {
    const screen = new FakeScreenService()
    const context = setup({ screen })
    context.controller.restoreHistory('old', 'answer')
    context.controller.cancel()
    context.transcriber.finalText = 'summarize this'
    await completeTurn(context)
    expect(screen.captures).toBe(1)
  })

  it('continues with an unrelated command when optional screen finishing stalls', async () => {
    const screen = new FakeScreenService()
    screen.finishGate = new Promise<void>(() => {})
    const context = setup({ screen })
    context.transcriber.finalText = 'open Slack'
    await completeTurn(context)
    await vi.advanceTimersByTimeAsync(3000)
    expect(context.actionClient.actOptions).toHaveLength(1)
    expect(context.actionClient.screenInputs).toHaveLength(0)
  })

  it('times out a stalled unmarked screen capture without making a vision request', async () => {
    const screen = new FakeScreenService()
    const capture = vi.spyOn(screen, 'capture').mockImplementation(() => new Promise(() => {}))
    const context = setup({ screen })
    context.transcriber.finalText = 'what is on my screen?'
    await completeTurn(context)
    await vi.advanceTimersByTimeAsync(3000)
    expect(capture).toHaveBeenCalledOnce()
    expect(context.actionClient.screenInputs).toHaveLength(0)
    expect(context.presenter.payloads.at(-1)?.phase).toBe('error')
  })

  it('follows up a planner look_at_screen directive with one vision request', async () => {
    const screen = new FakeScreenService()
    const context = setup({ screen })
    context.transcriber.finalText = 'why is this happening'
    context.actionClient.response = {
      status: 'ok',
      action: 'look_at_screen',
      message: '',
      spokenResponse: null
    }

    await completeTurn(context)

    expect(context.actionClient.transcripts).toEqual(['why is this happening'])
    expect(screen.captures).toBe(1)
    expect(context.actionClient.screenInputs).toEqual([
      {
        question: 'why is this happening',
        imageBase64: SCREEN_FRAME.imageBase64,
        marked: false
      }
    ])
    const result = context.presenter.payloads.at(-1)
    expect(result?.phase).toBe('result')
    expect(result?.message).toBe(context.actionClient.screenAnswer)
    expect(result?.spoken).toBe(context.actionClient.screenAnswer)
  })

  it('reports a marked capture error without calling /act or the vision endpoint', async () => {
    const screen = new FakeScreenService()
    screen.turn = {
      marked: true,
      frame: null,
      error: 'Screen capture timed out. Try again.'
    }
    const context = setup({ screen })

    await completeTurn(context)

    expect(context.actionClient.transcripts).toEqual([])
    expect(context.actionClient.screenInputs).toEqual([])
    const state = context.presenter.payloads.at(-1)
    expect(state?.phase).toBe('error')
    expect(state?.message).toContain('Screen capture timed out. Try again.')
  })

  it('reports a failed vision request as an error state', async () => {
    const screen = new FakeScreenService()
    screen.turn = { marked: true, frame: SCREEN_FRAME, error: null }
    const context = setup({ screen })
    context.actionClient.screenError = new Error('Screen reading timed out. Try again.')

    await completeTurn(context)

    const state = context.presenter.payloads.at(-1)
    expect(state?.phase).toBe('error')
    expect(state?.message).toBe('Screen reading timed out. Try again.')
  })

  it('reports an empty vision answer as an error', async () => {
    const screen = new FakeScreenService()
    screen.turn = { marked: true, frame: SCREEN_FRAME, error: null }
    const context = setup({ screen })
    context.actionClient.screenAnswer = '   '

    await completeTurn(context)

    const state = context.presenter.payloads.at(-1)
    expect(state?.phase).toBe('error')
    expect(state?.message).toMatch(/empty/i)
  })

  it('reports a failed no-mark capture as an error state', async () => {
    const screen = new FakeScreenService()
    screen.captureError = new Error('No screen source matched this monitor.')
    const context = setup({ screen })
    context.transcriber.finalText = 'what is this?'

    await completeTurn(context)

    expect(context.actionClient.transcripts).toEqual([])
    const state = context.presenter.payloads.at(-1)
    expect(state?.phase).toBe('error')
    expect(state?.message).toContain('No screen source matched this monitor.')
  })

  it('keeps the final screen answer visible for eight seconds', async () => {
    const screen = new FakeScreenService()
    screen.turn = { marked: true, frame: SCREEN_FRAME, error: null }
    const context = setup({ screen })

    await completeTurn(context)

    await vi.advanceTimersByTimeAsync(7_999)
    expect(context.presenter.hidden).toBe(0)

    await vi.advanceTimersByTimeAsync(1)
    expect(context.presenter.hidden).toBe(1)
  })

  it('holds the notch open until the spoken answer finishes', async () => {
    const screen = new FakeScreenService()
    screen.turn = { marked: true, frame: SCREEN_FRAME, error: null }
    const context = setup({ screen })

    await completeTurn(context)
    context.controller.setSpeechActive(true)

    await vi.advanceTimersByTimeAsync(8_000)
    expect(context.presenter.hidden).toBe(0)

    context.controller.setSpeechActive(false)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(context.presenter.hidden).toBe(1)
  })

  it('hides on the normal deadline when speech ends first', async () => {
    const screen = new FakeScreenService()
    screen.turn = { marked: true, frame: SCREEN_FRAME, error: null }
    const context = setup({ screen })

    await completeTurn(context)
    context.controller.setSpeechActive(true)
    context.controller.setSpeechActive(false)

    await vi.advanceTimersByTimeAsync(7_999)
    expect(context.presenter.hidden).toBe(0)

    await vi.advanceTimersByTimeAsync(1)
    expect(context.presenter.hidden).toBe(1)
  })

  it('does not carry a pending speech hold into the next session', async () => {
    const screen = new FakeScreenService()
    screen.turn = { marked: true, frame: SCREEN_FRAME, error: null }
    const context = setup({ screen })

    await completeTurn(context)
    context.controller.setSpeechActive(true)
    await vi.advanceTimersByTimeAsync(8_000)
    expect(context.presenter.hidden).toBe(0)

    context.controller.start()
    context.controller.setSpeechActive(false)
    await vi.advanceTimersByTimeAsync(2_000)

    expect(context.presenter.hidden).toBe(0)
  })

  it('starts the overlay once and cancels it on Escape', () => {
    const screen = new FakeScreenService()
    const context = setup({ screen })

    context.controller.start()
    expect(screen.begins).toBe(1)

    context.controller.cancel()
    expect(screen.cancels).toBe(1)
    expect(screen.finishes).toBe(0)
  })

  it('finishes the screen turn only once per session', async () => {
    const screen = new FakeScreenService()
    const context = setup({ screen })

    context.controller.start()
    context.controller.pushAudio(speech(1), 16_000)
    context.controller.stop()
    context.controller.stop()
    context.controller.audioEnded()
    await vi.advanceTimersByTimeAsync(0)

    expect(screen.finishes).toBe(1)
  })

  it('cancels the overlay when disposed', () => {
    const screen = new FakeScreenService()
    const context = setup({ screen })

    context.controller.start()
    context.controller.dispose()

    expect(screen.cancels).toBeGreaterThanOrEqual(1)
  })
})

describe('NotchController escape & cancel', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('is a no-op when requestEscapeDismiss is called while idle and hidden', () => {
    const screen = new FakeScreenService()
    const context = setup({ screen })

    context.controller.requestEscapeDismiss()

    expect(context.presenter.dismisses).toBe(0)
    expect(context.presenter.hidden).toBe(0)
    expect(screen.cancels).toBe(0)
    expect(context.turnCompletes()).toBe(0)
  })

  it('cancels an active session, triggers dismissWithAnimation without immediate hide, ignores late responses, and hides after fallback timer', async () => {
    const screen = new FakeScreenService()
    const context = setup({ screen })
    let resolveAct: ((value: ActionResponse) => void) | null = null
    context.actionClient.act = () =>
      new Promise<ActionResponse>((resolve) => {
        resolveAct = resolve
      })

    context.controller.start()
    context.controller.pushAudio(speech(1), 16_000)
    context.controller.stop()
    context.controller.audioEnded()
    await vi.advanceTimersByTimeAsync(0)

    expect(context.presenter.payloads.at(-1)?.phase).toBe('acting')

    context.controller.requestEscapeDismiss()

    expect(context.controller.active).toBe(false)
    expect(context.presenter.dismisses).toBe(1)
    expect(context.presenter.hidden).toBe(0)
    expect(screen.cancels).toBe(1)
    expect(context.turnCompletes()).toBe(1)

    resolveAct!({
      status: 'ok',
      action: 'open_app',
      message: 'Late result',
      dryRun: true
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(context.presenter.payloads.at(-1)?.phase).toBe('acting')

    await vi.advanceTimersByTimeAsync(259)
    expect(context.presenter.hidden).toBe(0)

    await vi.advanceTimersByTimeAsync(1)
    expect(context.presenter.hidden).toBe(1)
  })

  it('clears the escape fallback timer when dismissResults completes first', async () => {
    const context = setup()
    await completeTurn(context)

    context.controller.requestEscapeDismiss()
    expect(context.presenter.dismisses).toBe(1)
    expect(context.presenter.hidden).toBe(0)

    await vi.advanceTimersByTimeAsync(200)
    context.controller.dismissResults()
    expect(context.presenter.hidden).toBe(1)

    await vi.advanceTimersByTimeAsync(500)
    expect(context.presenter.hidden).toBe(1)
  })

  it('falls back to presenter.hide() when dismissWithAnimation is not provided', () => {
    let hidden = 0
    const basicPresenter: NotchPresenter = {
      show: () => undefined,
      hide: () => {
        hidden += 1
      },
      startSession: () => undefined,
      stopSession: () => undefined,
      cancelSession: () => undefined,
      update: () => undefined
    }

    const controller = new NotchController({
      presenter: basicPresenter,
      getTranscriber: () => new FakeTranscriber(),
      actionClient: new FakeActionClient(),
      paste: new FakePaste(),
      fileService: new FakeFileService()
    })

    controller.start()
    controller.requestEscapeDismiss()

    expect(hidden).toBe(1)
    controller.dispose()
  })

  it('clears a pending escape fallback timer when start() begins a new turn', async () => {
    const context = setup()
    await completeTurn(context)

    context.controller.requestEscapeDismiss()
    await vi.advanceTimersByTimeAsync(100)

    context.controller.start()
    await vi.advanceTimersByTimeAsync(300)

    expect(context.presenter.hidden).toBe(0)
    expect(context.controller.active).toBe(true)
    context.controller.dispose()
  })

  it('cancelActiveWork aborts active work and speech without calling hide()', () => {
    const screen = new FakeScreenService()
    const context = setup({ screen })

    context.controller.start()
    context.controller.pushAudio(speech(1), 16_000)
    context.controller.setSpeechActive(true)
    context.controller.cancelActiveWork()

    expect(context.controller.active).toBe(false)
    expect(context.transcriber.cancels).toBe(1)
    expect(screen.cancels).toBe(1)
    expect(context.presenter.speechStates.at(-1)).toBe(false)
    expect(context.presenter.hidden).toBe(0)
    expect(context.turnCompletes()).toBe(1)

    context.controller.dismissResults()
    expect(context.presenter.hidden).toBe(1)
  })

  it('dismissResults aborts an active session and hides', () => {
    const screen = new FakeScreenService()
    const context = setup({ screen })

    context.controller.start()
    context.controller.pushAudio(speech(1), 16_000)
    context.controller.stop()
    context.controller.dismissResults()

    expect(context.controller.active).toBe(false)
    expect(context.transcriber.cancels).toBe(1)
    expect(screen.cancels).toBe(1)
    expect(context.presenter.hidden).toBe(1)
    expect(context.turnCompletes()).toBe(1)
  })

  describe('text input', () => {
    it('startTyping stops an active session and cancels speech without hiding', () => {
      const screen = new FakeScreenService()
      const context = setup({ screen })

      context.controller.start()
      context.controller.pushAudio(speech(1), 16_000)
      context.controller.setSpeechActive(true)

      context.controller.startTyping()

      expect(context.controller.active).toBe(false)
      expect(context.transcriber.cancels).toBe(1)
      expect(screen.cancels).toBe(1)
      expect(context.presenter.speechStates.at(-1)).toBe(false)
      expect(context.presenter.stops).toBe(1)
      expect(context.presenter.hidden).toBe(0)
      expect(context.turnCompletes()).toBe(1)
    })

    it('submitText cancels active speech session, emits acting, calls actionClient.act, and emits result', async () => {
      const context = setup()
      context.controller.start()
      context.controller.pushAudio(speech(1), 16_000)

      context.actionClient.response = {
        status: 'ok',
        action: 'open_app',
        message: 'Opening Calculator.',
        dryRun: false,
        spokenResponse: 'Opening Calculator.'
      }

      await context.controller.submitText('open calculator')

      expect(context.controller.active).toBe(false)
      expect(context.transcriber.cancels).toBe(1)
      expect(context.actionClient.transcripts).toEqual(['open calculator'])

      const states = context.presenter.states
      const actingState = states.find((s) => s.phase === 'acting')
      expect(actingState).toEqual({
        phase: 'acting',
        transcript: 'open calculator',
        message: 'Working on it…'
      })

      const lastPayload = context.presenter.payloads.at(-1)
      expect(lastPayload?.phase).toBe('result')
      expect(lastPayload?.transcript).toBe('open calculator')
      expect(lastPayload?.message).toBe('Opening Calculator.')
      expect(lastPayload?.spoken).toBe('Opening Calculator.')
    })

    it('submitText handles actionClient error gracefully', async () => {
      const context = setup()
      context.actionClient.act = vi.fn().mockRejectedValue(new Error('Backend offline'))

      await context.controller.submitText('check status')

      const lastPayload = context.presenter.payloads.at(-1)
      expect(lastPayload?.phase).toBe('error')
      expect(lastPayload?.transcript).toBe('check status')
      expect(lastPayload?.message).toBe('The request was interrupted. Please try again.')
    })

    it('submitText handles paste if response action is type', async () => {
      const context = setup()
      context.actionClient.response = {
        status: 'ok',
        action: 'type',
        text: 'Hello typed world',
        message: 'Typing text.',
        dryRun: false
      }

      await context.controller.submitText('write hello')

      expect(context.paste.pasted).toEqual(['Hello typed world'])
      const lastPayload = context.presenter.payloads.at(-1)
      expect(lastPayload?.phase).toBe('result')
      expect(lastPayload?.message).toBe('Typing text.')
    })

    it('submitText speaks an edit_text result without printing it', async () => {
      const context = setup()
      context.actionClient.response = {
        status: 'ok',
        action: 'edit_text',
        text: 'A clearer sentence.',
        message: 'Updated your selection.',
        dryRun: false
      }

      await context.controller.submitText('make it clearer')

      expect(context.paste.pasted).toEqual(['A clearer sentence.'])
      const lastPayload = context.presenter.payloads.at(-1)
      expect(lastPayload?.phase).toBe('result')
      expect(lastPayload?.message).toBeNull()
      expect(lastPayload?.spoken).toBe('Updated your selection.')
    })

    it('restores history item: clears active turn, shows presenter, sets transcript, emits result phase with prompt and reply', () => {
      const context = setup()
      context.controller.start()

      context.controller.restoreHistory('What is 2+2?', '4')

      expect(context.presenter.shown).toBeGreaterThan(0)
      const lastPayload = context.presenter.payloads.at(-1)
      expect(lastPayload?.phase).toBe('result')
      expect(lastPayload?.status).toBe('ok')
      expect(lastPayload?.transcript).toBe('What is 2+2?')
      expect(lastPayload?.message).toBe('4')
      expect(lastPayload?.spoken).toBeNull()
    })

    it('restores history item without a stale pinned chip', () => {
      const context = setup()
      context.controller.start()
      context.controller.attachSelectedText('stale chip')
      expect(context.presenter.payloads.at(-1)?.selectedText).toEqual(['stale chip'])

      context.controller.restoreHistory('What is 2+2?', '4')

      const lastPayload = context.presenter.payloads.at(-1)
      expect(lastPayload?.phase).toBe('result')
      expect(lastPayload?.selectedText).toBeNull()
      expect(lastPayload?.transcript).toBe('What is 2+2?')
      expect(lastPayload?.message).toBe('4')
      expect(context.controller.selectedTextSnapshot).toEqual([])
    })

    it('sets isActing, hasActiveWork, and isBusy while submitText is in flight', async () => {
      const context = setup()
      let resolveAct!: (resp: { status: 'ok'; action: string; message: string; dryRun: boolean }) => void
      context.actionClient.act = vi.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveAct = resolve
          })
      )

      expect(context.controller.isActing()).toBe(false)
      expect(context.controller.hasActiveWork()).toBe(false)
      expect(context.controller.isBusy()).toBe(false)

      const submissionPromise = context.controller.submitText('summarize this page')

      expect(context.controller.isActing()).toBe(true)
      expect(context.controller.hasActiveWork()).toBe(true)
      expect(context.controller.isBusy()).toBe(true)

      resolveAct({
        status: 'ok',
        action: 'none',
        message: 'Summary complete.',
        dryRun: false
      })
      await submissionPromise

      expect(context.controller.isActing()).toBe(false)
    })
  })

  describe('pinned selection', () => {
    it('starts a fresh turn with no pinned selection', () => {
      const { presenter, controller } = setup()

      controller.start()

      expect(presenter.payloads.at(-1)?.selectedText).toBeNull()
      expect(controller.selectedTextSnapshot).toEqual([])

      controller.dispose()
    })

    it('pins a highlighted selection mid-turn without touching the phase', () => {
      const { presenter, controller } = setup()
      controller.start()

      controller.attachSelectedText('  hello  world ')

      const payload = presenter.payloads.at(-1)
      expect(payload?.selectedText).toEqual(['hello  world'])
      expect(payload?.phase).toBe('listening')
      expect(payload?.transcript).toBeNull()
      expect(payload?.message).toBeNull()

      controller.dispose()
    })

    it('ignores blank and duplicate selections', () => {
      const { presenter, controller } = setup()
      controller.start()
      controller.attachSelectedText('hello')
      const published = presenter.payloads.length

      controller.attachSelectedText('hello')
      controller.attachSelectedText('   ')

      expect(presenter.payloads).toHaveLength(published)
      expect(controller.selectedTextSnapshot).toEqual(['hello'])

      controller.dispose()
    })

    it('republishes the state without a selection when the chip is removed', () => {
      const { presenter, controller } = setup()
      controller.start()
      controller.attachSelectedText('hello')

      controller.removeSelectedText(0)

      expect(presenter.payloads.at(-1)?.selectedText).toBeNull()
      expect(controller.selectedTextSnapshot).toEqual([])

      controller.dispose()
    })

    it('keeps a selection captured while the hold was still arming', () => {
      const { presenter, controller } = setup()

      controller.attachSelectedText('picked early')
      controller.start()

      const payload = presenter.payloads.at(-1)
      expect(payload?.phase).toBe('listening')
      expect(payload?.selectedText).toEqual(['picked early'])

      controller.dispose()
    })

    it('drops the previous chip when the next press captured nothing', async () => {
      const context = setup()
      context.controller.start()
      context.controller.attachSelectedText('old chip')
      context.controller.pushAudio(speech(1), 16_000)
      context.controller.stop()
      context.controller.audioEnded()
      await vi.advanceTimersByTimeAsync(0)
      expect(context.presenter.payloads.at(-1)?.selectedText).toEqual(['old chip'])

      context.controller.start()

      expect(context.presenter.payloads.at(-1)?.selectedText).toBeNull()
      expect(context.controller.selectedTextSnapshot).toEqual([])

      context.controller.dispose()
    })

    it('sends the pinned selection with the action', async () => {
      const context = setup()
      context.controller.start()
      context.controller.attachSelectedText('hello world')
      context.controller.pushAudio(speech(1), 16_000)
      context.controller.stop()
      context.controller.audioEnded()

      await vi.advanceTimersByTimeAsync(0)

      expect(context.actionClient.transcripts).toEqual(['open notepad'])
      expect(context.actionClient.actOptions).toEqual([{ selectedText: 'hello world' }])
    })

    it('sends null when nothing was pinned', async () => {
      const context = setup()
      await runTurn(context, {
        status: 'ok',
        action: 'open_app',
        message: 'Opening Notepad.',
        dryRun: true
      })

      expect(context.actionClient.actOptions).toEqual([{ selectedText: null }])
    })

    it('pastes an edit_text response over the selection and only speaks the result', async () => {
      const context = setup()
      await runTurn(context, {
        status: 'ok',
        action: 'edit_text',
        message: 'Updated your selection.',
        text: 'A clearer sentence.',
        dryRun: false
      })

      expect(context.paste.pasted).toEqual(['A clearer sentence.'])
      const payload = context.presenter.payloads.at(-1)
      expect(payload?.phase).toBe('result')
      expect(payload?.message).toBeNull()
      expect(payload?.spoken).toBe('Updated your selection.')
    })

    it('keeps the message when an edit_text response has nothing to paste', async () => {
      const context = setup()
      await runTurn(context, {
        status: 'ok',
        action: 'edit_text',
        message: 'Nothing to replace.',
        dryRun: false
      })

      expect(context.paste.pasted).toEqual([])
      const payload = context.presenter.payloads.at(-1)
      expect(payload?.phase).toBe('result')
      expect(payload?.message).toBe('Nothing to replace.')
    })

    it('shows a plain error when the replacement cannot be pasted', async () => {
      const context = setup()
      context.paste.error = new Error('paste failed')

      await runTurn(context, {
        status: 'ok',
        action: 'edit_text',
        message: 'Replaced your selection.',
        text: 'A clearer sentence.',
        dryRun: false
      })

      const payload = context.presenter.payloads.at(-1)
      expect(payload?.phase).toBe('error')
      expect(payload?.message).toBe("Couldn't replace your selection.")
      expect(payload?.spoken).toBe("Couldn't replace your selection.")
      expect(context.controller.isActing()).toBe(false)

      await vi.advanceTimersByTimeAsync(3_500)
      expect(context.presenter.hidden).toBe(1)
    })

    it('never pastes for a non-edit_text response', async () => {
      const context = setup()
      await runTurn(context, {
        status: 'ok',
        action: 'open_app',
        message: 'Opening Notepad.',
        text: 'ignored',
        dryRun: true
      })

      expect(context.paste.pasted).toEqual([])
      const payload = context.presenter.payloads.at(-1)
      expect(payload?.phase).toBe('result')
      expect(payload?.message).toBe('Opening Notepad.')
    })

    it('clears the pinned selection when a turn is replaced or cancelled', () => {
      const context = setup()
      context.controller.start()
      context.controller.attachSelectedText('hello')

      context.controller.startTyping()
      expect(context.controller.selectedTextSnapshot).toEqual([])

      context.controller.attachSelectedText('again')
      context.controller.cancel()
      expect(context.controller.selectedTextSnapshot).toEqual([])
    })
  })

  describe('speech readiness guard', () => {
    it('blocks command recording with "No speech model ready" error when ensureSpeechReady returns false', () => {
      vi.useFakeTimers()
      try {
        const screen = new FakeScreenService()
        const context = setup({
          screen,
          ensureSpeechReady: () => false
        })
        const startTurnSpy = vi.spyOn(context.transcriber, 'startTurn')
        const hideSpy = vi.spyOn(context.presenter, 'hide')

        context.controller.start()

        expect(startTurnSpy).not.toHaveBeenCalled()
        expect(screen.begins).toBe(0)
        expect(context.activities).toEqual(['error'])
        expect(context.turnCompletes()).toBe(1)
        expect(JSON.stringify(context.presenter)).toContain('No speech model ready')
        expect(hideSpy).not.toHaveBeenCalled()

        vi.advanceTimersByTime(3_500)
        expect(hideSpy).toHaveBeenCalledTimes(1)
      } finally {
        vi.useRealTimers()
      }
    })

    it('blocks dictation when ensureSpeechReady returns false and starts normally when true', async () => {
      let ready = false
      const dictationStart = vi.fn().mockResolvedValue(undefined)
      const context = setup({
        ensureSpeechReady: () => ready,
        dictationCoordinator: { start: dictationStart } as unknown as NonNullable<
          ConstructorParameters<typeof NotchController>[0]['dictationCoordinator']
        >
      })

      await context.controller.startDictation()
      expect(dictationStart).not.toHaveBeenCalled()
      expect(context.activities).toEqual(['error'])
      expect(context.turnCompletes()).toBe(1)

      ready = true
      ready = true
      await context.controller.startDictation()
      expect(dictationStart).toHaveBeenCalledTimes(1)
    })
  })
})

describe('NotchController VoiceOS hands-free & composer transitions', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('forwards handsFree on start and upgrades in place via enterHandsFree()', () => {
    const startCalls: Array<{ sessionId: number; options?: { handsFree?: boolean; skipSound?: boolean } }> = []
    const stopCalls: Array<{ handsFree?: boolean; skipSound?: boolean } | undefined> = []
    const cancelCalls: Array<{ handsFree?: boolean; skipSound?: boolean } | undefined> = []
    const base = new FakePresenter()
    const spyPresenter: NotchPresenter = {
      show: () => base.show(),
      hide: () => base.hide(),
      dismissWithAnimation: () => base.dismissWithAnimation(),
      setSpeechActive: (active) => base.setSpeechActive(active),
      startSession: (sessionId, options) => {
        startCalls.push({ sessionId, options })
        base.startSession(sessionId)
      },
      stopSession: (options) => {
        stopCalls.push(options)
        base.stopSession()
      },
      cancelSession: (options) => {
        cancelCalls.push(options)
        base.cancelSession()
      },
      update: (state) => base.update(state)
    }

    const controller = new NotchController({
      presenter: spyPresenter,
      getTranscriber: () => new FakeTranscriber(),
      actionClient: new FakeActionClient(),
      paste: new FakePaste(),
      fileService: new FakeFileService(),
      now: () => 1_000
    })

    controller.start({ handsFree: false })
    expect(startCalls.at(-1)?.options).toEqual({ handsFree: false })
    expect(base.payloads.at(-1)?.handsFree).toBe(false)

    controller.enterHandsFree()
    expect(base.payloads.at(-1)).toMatchObject({
      phase: 'listening',
      handsFree: true,
      skipSound: true
    })

    controller.stop()
    expect(stopCalls.at(-1)).toEqual({ handsFree: true })

    controller.cancel({ skipSound: true })
    expect(cancelCalls.at(-1)).toMatchObject({ skipSound: true })
    controller.dispose()
  })

  it('openTextComposerFromTap cancels provisional voice silently, preserves selectedText, shows presenter, focuses window and input', () => {
    const cancelCalls: Array<{ handsFree?: boolean; skipSound?: boolean } | undefined> = []
    const focusableCalls: boolean[] = []
    let focusInputCalls = 0
    const base = new FakePresenter()
    const spyPresenter: NotchPresenter = {
      show: () => base.show(),
      hide: () => base.hide(),
      startSession: (id) => base.startSession(id),
      stopSession: () => base.stopSession(),
      cancelSession: (options) => {
        cancelCalls.push(options)
        base.cancelSession()
      },
      update: (state) => base.update(state),
      setKeyboardFocusable: (focusable) => focusableCalls.push(focusable),
      focusInput: () => {
        focusInputCalls += 1
      }
    }

    const transcriber = new FakeTranscriber()
    const controller = new NotchController({
      presenter: spyPresenter,
      getTranscriber: () => transcriber,
      actionClient: new FakeActionClient(),
      paste: new FakePaste(),
      fileService: new FakeFileService(),
      now: () => 1_000
    })

    controller.start({ handsFree: false })
    controller.attachSelectedText('selected snippet')

    controller.openTextComposerFromTap()

    expect(controller.active).toBe(false)
    expect(transcriber.cancels).toBe(1)
    expect(cancelCalls.at(-1)).toMatchObject({ skipSound: true })
    expect(base.hidden).toBe(0)
    expect(controller.selectedTextSnapshot).toEqual(['selected snippet'])
    expect(base.payloads.at(-1)?.selectedText).toEqual(['selected snippet'])
    expect(focusableCalls).toEqual([true])
    expect(focusInputCalls).toBe(1)

    // A late selection arriving after quick tap opens composer attaches to it,
    // and once dismissed does not leak into the next voice turn.
    controller.dismissResults()
    controller.start({ handsFree: false })
    controller.openTextComposerFromTap()
    controller.attachSelectedText('late tap snippet')
    expect(controller.selectedTextSnapshot).toEqual(['late tap snippet'])
    controller.dismissResults()
    controller.start()
    expect(controller.selectedTextSnapshot).toEqual([])

    controller.dispose()
  })

  it('silently dismisses empty hands-free turns without showing an error', async () => {
    const cancelCalls: Array<{ handsFree?: boolean; skipSound?: boolean } | undefined> = []
    const base = new FakePresenter()
    const spyPresenter: NotchPresenter = {
      show: () => base.show(),
      hide: () => base.hide(),
      startSession: (id) => base.startSession(id),
      stopSession: () => base.stopSession(),
      cancelSession: (options) => {
        cancelCalls.push(options)
        base.cancelSession()
      },
      update: (state) => base.update(state)
    }
    const transcriber = new FakeTranscriber()
    transcriber.finalText = '   '
    const actionClient = new FakeActionClient()

    const controller = new NotchController({
      presenter: spyPresenter,
      getTranscriber: () => transcriber,
      actionClient,
      paste: new FakePaste(),
      fileService: new FakeFileService(),
      now: () => 1_000
    })

    // Empty transcript in hands-free mode -> silent cancel
    controller.start({ handsFree: true })
    controller.pushAudio(speech(1), 16_000)
    controller.stop()
    controller.audioEnded()
    await vi.advanceTimersByTimeAsync(0)

    expect(actionClient.transcripts).toEqual([])
    expect(base.payloads.some((p) => p.phase === 'error')).toBe(false)
    expect(base.hidden).toBe(1)
    expect(cancelCalls.at(-1)).toMatchObject({ skipSound: true })

    // Zero audio samples in hands-free mode -> shows no-signal warning card (VoiceOS parity)
    controller.start({ handsFree: true })
    controller.stop()
    controller.audioEnded()
    await vi.advanceTimersByTimeAsync(0)

    expect(base.payloads.at(-1)).toMatchObject({
      phase: 'error',
      message: "I couldn't hear you",
      spoken: '',
      micFailureReason: 'no-signal'
    })
    expect(base.hidden).toBe(1)

    await vi.advanceTimersByTimeAsync(10_000)
    expect(base.hidden).toBe(1)

    controller.dispose()
  })

  it('covers active dictation in hasActiveWork, requestEscapeDismiss, and forwards enter/cancelDictation', async () => {
    let state: 'idle' | 'recording' | 'transcribing' | 'pasting' | 'error' = 'idle'
    const startMock = vi.fn(async () => {
      state = 'recording'
    })
    const enterHandsFreeMock = vi.fn()
    const cancelMock = vi.fn(async () => {
      state = 'idle'
    })

    const context = setup({
      dictationCoordinator: {
        getState: () => state,
        start: startMock,
        enterHandsFree: enterHandsFreeMock,
        cancel: cancelMock
      } as unknown as NonNullable<
        ConstructorParameters<typeof NotchController>[0]['dictationCoordinator']
      >
    })

    expect(context.controller.hasActiveWork()).toBe(false)

    await context.controller.startDictation({ handsFree: true })
    expect(startMock).toHaveBeenCalledWith({ handsFree: true })
    expect(context.controller.hasActiveWork()).toBe(true)

    context.controller.enterDictationHandsFree()
    expect(enterHandsFreeMock).toHaveBeenCalledTimes(1)

    context.controller.requestEscapeDismiss()
    expect(cancelMock).toHaveBeenCalledWith({ skipSound: true })
    expect(context.controller.hasActiveWork()).toBe(false)
  })
})

describe('NotchController mediaDuck lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function createMockMediaDuck() {
    const events: string[] = []
    return {
      events,
      mediaDuck: {
        onRecordingStart: vi.fn((opts: { mode: string }) => events.push(`start:${opts.mode}`)),
        onRecordingStop: vi.fn((opts: { mode: string }) => events.push(`stop:${opts.mode}`)),
        onRecordingCancel: vi.fn(() => events.push('cancel')),
        onTypedAgentTurnStart: vi.fn(() => events.push('typed-start')),
        onAgentSpeakingChanged: vi.fn((speaking: boolean) => events.push(`speaking:${speaking}`)),
        onAgentTurnSettled: vi.fn(() => events.push('settled'))
      }
    }
  }

  it('tracks voice start, stop, speech, and finalize success/error', async () => {
    const { mediaDuck, events } = createMockMediaDuck()
    const context = setup({ mediaDuck })

    context.controller.start()
    context.controller.pushAudio(speech(1), 16_000)
    context.controller.stop()
    context.controller.audioEnded()
    await vi.advanceTimersByTimeAsync(0)

    context.controller.setSpeechActive(true)
    context.controller.setSpeechActive(false)

    expect(events).toEqual([
      'start:agent',
      'stop:agent',
      'settled',
      'speaking:true',
      'speaking:false'
    ])

    events.length = 0
    context.actionClient.response = {
      status: 'error',
      action: 'open_app',
      message: 'Failed',
      dryRun: false
    }
    context.controller.start()
    context.controller.pushAudio(speech(1), 16_000)
    context.controller.stop()
    context.controller.audioEnded()
    await vi.advanceTimersByTimeAsync(0)

    expect(events).toEqual(['start:agent', 'stop:agent', 'settled'])
    context.controller.dispose()
  })

  it('cancels duck on cancel(), audioError(), openTextComposerFromTap(), and settles typed submitText()', async () => {
    const { mediaDuck, events } = createMockMediaDuck()
    const context = setup({ mediaDuck })

    context.controller.start()
    context.controller.cancel()
    expect(events).toEqual(['start:agent', 'cancel'])

    events.length = 0
    context.controller.start()
    context.controller.audioError('mic died')
    expect(events).toEqual(['start:agent', 'cancel'])

    events.length = 0
    context.controller.start()
    context.controller.openTextComposerFromTap()
    expect(events).toEqual(['start:agent', 'cancel'])

    events.length = 0
    await context.controller.submitText('open calendar')
    expect(events).toEqual(['typed-start', 'settled'])

    events.length = 0
    context.actionClient.act = async () => {
      throw new Error('network error')
    }
    await context.controller.submitText('retry')
    expect(events).toEqual(['typed-start', 'settled'])

    context.controller.dispose()
  })
})

describe('NotchController resting idle lifecycle', () => {
  it('collapses to resting idle instead of hiding when restingEnabled is true and force-hides on dispose or disable', () => {
    const context = setup({ restingEnabled: true })

    expect(context.presenter.restingStates).toEqual([true])
    expect(context.controller.isVisible()).toBe(false)

    // Opening composer from resting tap marks controller visible and focusable
    context.controller.openTextComposerFromTap()
    expect(context.controller.isVisible()).toBe(true)
    expect(context.presenter.shown).toBe(1)
    expect(context.presenter.focusableStates.at(-1)).toBe(true)

    // Dismissing collapses to idle instead of hiding the BrowserWindow
    context.controller.dismissResults()
    expect(context.controller.isVisible()).toBe(false)
    expect(context.presenter.collapsed).toBe(1)
    expect(context.presenter.hidden).toBe(0)
    expect(context.presenter.focusableStates.at(-1)).toBe(false)

    // Disabling resting mode while idle hides the window
    context.controller.setRestingEnabled(false)
    expect(context.presenter.restingStates).toEqual([true, false])
    expect(context.presenter.hidden).toBe(1)

    // Re-enabling resting mode then disposing still force-hides on teardown
    context.controller.setRestingEnabled(true)
    // Repeating the same restingEnabled state is a no-op (does not re-notify presenter)
    context.controller.setRestingEnabled(true)
    expect(context.presenter.restingStates).toEqual([true, false, true])

    context.controller.openTextComposerFromTap()
    context.controller.dispose()
    expect(context.presenter.hidden).toBe(2)
  })
})

describe('NotchController turn stages', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function holdAct(context: ReturnType<typeof setup>) {
    let release: (response: ActionResponse) => void = () => {}
    context.actionClient.act = vi.fn(
      () =>
        new Promise<ActionResponse>((resolve) => {
          release = resolve
        })
    )
    return {
      release: (response: ActionResponse = { status: 'ok', action: 'none', message: 'Done.' }) =>
        release(response)
    }
  }

  function lastPayload(context: ReturnType<typeof setup>): NotchStatePayload | undefined {
    return context.presenter.payloads.at(-1)
  }

  it('produces no activity pills on routing while updating message to Thinking…', async () => {
    const context = setup()
    const held = holdAct(context)
    const pending = context.controller.submitText('send an email')

    context.controller.applyTurnStage({ kind: 'routing' })

    const payload = lastPayload(context)
    expect(payload?.phase).toBe('acting')
    expect(payload?.steps ?? []).toEqual([])
    expect(payload?.message).toBe('Thinking…')

    held.release()
    await pending
  })

  it('produces no activity pills on route while updating status message', async () => {
    const context = setup()
    const held = holdAct(context)
    const pending = context.controller.submitText('send an email')

    context.controller.applyTurnStage({ kind: 'routing' })
    context.controller.applyTurnStage({ kind: 'route', categories: ['gmail', 'slack'] })

    expect(lastPayload(context)?.steps ?? []).toEqual([])
    expect(lastPayload(context)?.message).toContain('Gmail')

    context.controller.applyTurnStage({ kind: 'route', categories: ['apps'] })
    expect(lastPayload(context)?.steps ?? []).toEqual([])
    expect(lastPayload(context)?.message).toBe('Opening app…')

    context.controller.applyTurnStage({ kind: 'route', categories: ['writing'] })
    expect(lastPayload(context)?.steps ?? []).toEqual([])
    expect(lastPayload(context)?.message).toBe('Writing…')

    held.release()
    await pending
  })

  it('adds a running pill with id and toolName on tool, marks prior tool done, and deduplicates repeated running tool calls', async () => {
    const context = setup()
    const held = holdAct(context)
    const pending = context.controller.submitText('send an email')

    context.controller.applyTurnStage({ kind: 'routing' })
    context.controller.applyTurnStage({ kind: 'route', categories: ['gmail'] })
    context.controller.applyTurnStage({
      kind: 'tool',
      tool: 'send_email',
      label: 'Send email'
    })

    const firstSteps = lastPayload(context)?.steps ?? []
    expect(firstSteps).toHaveLength(1)
    expect(firstSteps[0]).toMatchObject({
      toolName: 'send_email',
      label: 'Running Send email…',
      state: 'running'
    })
    const firstId = firstSteps[0]?.id
    expect(typeof firstId).toBe('string')
    expect(firstId?.length).toBeGreaterThan(0)

    // Repeating the same running tool/label does not push a duplicate pill.
    context.controller.applyTurnStage({
      kind: 'tool',
      tool: 'send_email',
      label: 'Send email'
    })
    const dedupedSteps = lastPayload(context)?.steps ?? []
    expect(dedupedSteps).toHaveLength(1)
    expect(dedupedSteps[0]?.id).toBe(firstId)
    expect(dedupedSteps[0]?.state).toBe('running')

    // Starting a different tool marks the prior running pill done and appends the new one.
    context.controller.applyTurnStage({
      kind: 'tool',
      tool: 'read_calendar',
      label: 'Read calendar'
    })
    const twoSteps = lastPayload(context)?.steps ?? []
    expect(twoSteps).toHaveLength(2)
    expect(twoSteps[0]).toEqual({
      id: firstId,
      toolName: 'send_email',
      label: 'Running Send email…',
      state: 'done'
    })
    expect(twoSteps[1]).toMatchObject({
      toolName: 'read_calendar',
      label: 'Running Read calendar…',
      state: 'running'
    })
    expect(twoSteps[1]?.id).toBeTruthy()
    expect(twoSteps[1]?.id).not.toBe(firstId)

    held.release()
    await pending
  })

  it('marks the matching running tool pill done on tool_done while preserving id and toolName', async () => {
    const context = setup()
    const held = holdAct(context)
    const pending = context.controller.submitText('send an email')

    context.controller.applyTurnStage({ kind: 'routing' })
    context.controller.applyTurnStage({ kind: 'route', categories: ['gmail'] })
    context.controller.applyTurnStage({
      kind: 'tool',
      tool: 'send_email',
      label: 'Send email'
    })

    const runningStep = lastPayload(context)?.steps?.[0]
    expect(runningStep?.id).toBeTruthy()

    context.controller.applyTurnStage({ kind: 'tool_done', tool: 'send_email' })

    expect(lastPayload(context)?.steps).toEqual([
      {
        id: runningStep?.id,
        toolName: 'send_email',
        label: 'Running Send email…',
        state: 'done'
      }
    ])

    held.release()
    await pending
  })

  it('marks still-running tool pills done on answering without adding a Writing the reply… pill', async () => {
    // Read-then-answer turn: only the 1 tool pill exists and is marked done.
    const context = setup()
    const held = holdAct(context)
    const pending = context.controller.submitText('summarize my latest email')

    context.controller.applyTurnStage({ kind: 'routing' })
    context.controller.applyTurnStage({ kind: 'route', categories: ['gmail'] })
    context.controller.applyTurnStage({
      kind: 'tool',
      tool: 'gmail_search',
      label: 'Search Gmail'
    })
    const toolId = lastPayload(context)?.steps?.[0]?.id

    context.controller.applyTurnStage({ kind: 'answering' })

    expect(lastPayload(context)?.steps).toEqual([
      {
        id: toolId,
        toolName: 'gmail_search',
        label: 'Running Search gmail…',
        state: 'done'
      }
    ])
    expect(lastPayload(context)?.message).toBe('Writing the reply…')

    held.release()
    await pending

    // Plain chat turn with no tool: 0 pills exist.
    const chatHeld = holdAct(context)
    const chatPending = context.controller.submitText('tell me a joke')
    context.controller.applyTurnStage({ kind: 'routing' })
    context.controller.applyTurnStage({ kind: 'route', categories: ['chat'] })
    context.controller.applyTurnStage({ kind: 'answering' })

    expect(lastPayload(context)?.steps ?? []).toEqual([])
    expect(lastPayload(context)?.message).toBe('Writing the reply…')

    chatHeld.release()
    await chatPending
  })

  it('turns raw tool names and action labels into short human tags', async () => {
    const context = setup()
    const held = holdAct(context)
    const pending = context.controller.submitText('do the thing')

    context.controller.applyTurnStage({
      kind: 'tool',
      tool: 'gmail_send_email',
      label: 'send an email'
    })
    expect(lastPayload(context)?.steps?.at(-1)).toMatchObject({
      toolName: 'gmail_send_email',
      label: 'Running Send email…',
      state: 'running'
    })

    context.controller.applyTurnStage({ kind: 'tool_done', tool: 'gmail_send_email' })
    expect(lastPayload(context)?.steps?.at(-1)).toMatchObject({
      toolName: 'gmail_send_email',
      label: 'Running Send email…',
      state: 'done'
    })

    context.controller.applyTurnStage({ kind: 'tool', tool: 'open_app', label: 'open_app' })
    expect(lastPayload(context)?.steps?.at(-1)).toMatchObject({
      toolName: 'open_app',
      label: 'Running Open app…',
      state: 'running'
    })

    held.release()
    await pending
  })

  it('caps the visible list at four tool pills, dropping the oldest done tag before a running one', async () => {
    const context = setup()
    const held = holdAct(context)
    const pending = context.controller.submitText('check everything')

    const tools = [
      { tool: 'gmail_list', label: 'Check Gmail' },
      { tool: 'slack_list', label: 'Check Slack' },
      { tool: 'calendar_list', label: 'Check Calendar' },
      { tool: 'drive_list', label: 'Check Drive' },
      { tool: 'notion_search', label: 'Search Notion' }
    ]

    for (const item of tools) {
      context.controller.applyTurnStage({ kind: 'tool', ...item })
      context.controller.applyTurnStage({ kind: 'tool_done', tool: item.tool })
    }

    const steps = lastPayload(context)?.steps ?? []
    expect(steps).toHaveLength(4)
    expect(steps.map((step) => step.label)).toEqual([
      'Running Check slack…',
      'Running Check calendar…',
      'Running Check drive…',
      'Running Search notion…'
    ])

    held.release()
    await pending
  })

  it('clears turnSteps on new turn, response, fail, and dismiss', async () => {
    const context = setup()

    // 1. Response clears turnSteps
    const firstHold = holdAct(context)
    const firstPending = context.controller.submitText('send an email')
    context.controller.applyTurnStage({ kind: 'tool', tool: 'send_email', label: 'Send email' })
    expect(lastPayload(context)?.steps).toHaveLength(1)
    firstHold.release({ status: 'ok', action: 'none', message: 'Sent.' })
    await firstPending
    expect(lastPayload(context)?.phase).toBe('result')
    expect(lastPayload(context)?.steps).toBeUndefined()

    // 2. New turn starts without previous steps
    const secondHold = holdAct(context)
    const secondPending = context.controller.submitText('open notepad')
    expect(lastPayload(context)?.steps).toBeUndefined()
    expect(lastPayload(context)?.message).toBe('Working on it…')
    context.controller.applyTurnStage({ kind: 'routing' })
    expect(lastPayload(context)?.steps ?? []).toEqual([])
    secondHold.release()
    await secondPending

    // 3. Fail clears turnSteps
    let rejectAct: (err: Error) => void = () => {}
    context.actionClient.act = vi.fn(
      () =>
        new Promise<ActionResponse>((_, reject) => {
          rejectAct = reject
        })
    )
    const failPending = context.controller.submitText('fail turn')
    context.controller.applyTurnStage({ kind: 'tool', tool: 'bad_tool', label: 'Bad tool' })
    expect(lastPayload(context)?.steps).toHaveLength(1)
    rejectAct(new Error('boom'))
    await failPending
    expect(lastPayload(context)?.phase).toBe('error')
    expect(lastPayload(context)?.steps).toBeUndefined()

    // 4. Dismiss clears turnSteps so a subsequent turn has no stale steps
    const dismissHold = holdAct(context)
    const dismissPending = context.controller.submitText('dismiss turn')
    context.controller.applyTurnStage({ kind: 'tool', tool: 'slow_tool', label: 'Slow tool' })
    expect(lastPayload(context)?.steps).toHaveLength(1)
    context.controller.dismissResults()
    // Late stage after dismiss is ignored
    context.controller.applyTurnStage({ kind: 'answering' })
    dismissHold.release()
    await dismissPending

    const afterDismissHold = holdAct(context)
    const afterDismissPending = context.controller.submitText('fresh turn')
    context.controller.applyTurnStage({ kind: 'routing' })
    expect(lastPayload(context)?.steps ?? []).toEqual([])
    afterDismissHold.release()
    await afterDismissPending
  })

  it('keeps the fixed Working on it… fallback when no stages arrive', async () => {
    const context = setup()
    const held = holdAct(context)
    const pending = context.controller.submitText('open notepad')

    const acting = lastPayload(context)
    expect(acting?.phase).toBe('acting')
    expect(acting?.message).toBe('Working on it…')
    expect(acting?.steps).toBeUndefined()

    held.release()
    await pending
  })
})

describe('NotchController Phase 3A-2 staged cards, gestures, toggles, and targetEditable', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('always includes gestureShotThumbs, stagedDraft, and stagedPrompt on emitted payloads and preserves explicit spoken: null', async () => {
    const context = setup()
    context.controller.start()

    const listening = context.presenter.payloads.at(-1)
    expect(listening).toMatchObject({
      phase: 'listening',
      gestureShotThumbs: null,
      stagedDraft: null,
      stagedPrompt: null
    })
    expect('gestureShotThumbs' in (listening ?? {})).toBe(true)
    expect('stagedDraft' in (listening ?? {})).toBe(true)
    expect('stagedPrompt' in (listening ?? {})).toBe(true)

    context.actionClient.response = {
      status: 'ok',
      action: 'answer',
      message: 'Silent answer',
      spokenResponse: null
    }
    context.controller.pushAudio(speech(1), 16_000)
    context.controller.stop()
    context.controller.audioEnded()
    await vi.advanceTimersByTimeAsync(0)

    const result = context.presenter.payloads.at(-1)
    expect(result?.spoken).toBeNull()
    context.controller.dispose()
  })

  it('forwards RMS and chunk durationMs from pushAudio to screen.recordAudioRms only when agent session is active', () => {
    const screen = new FakeScreenService()
    let isCapturing = false
    const context = setup({
      screen,
      dictationCapture: {
        get isCapturing() {
          return isCapturing
        },
        push: vi.fn()
      } as unknown as NonNullable<
        ConstructorParameters<typeof NotchController>[0]['dictationCapture']
      >
    })

    // Inactive session -> ignored
    context.controller.pushAudio(new Float32Array(1_600).fill(0.2), 16_000)
    expect(screen.recordAudioRmsCalls).toEqual([])

    // Dictation mode -> short-circuits without calling screen.recordAudioRms
    context.controller.start()
    isCapturing = true
    context.controller.pushAudio(new Float32Array(1_600).fill(0.2), 16_000)
    expect(screen.recordAudioRmsCalls).toEqual([])

    // Normal agent mode -> computes normalized Float32 RMS and durationMs
    isCapturing = false
    context.controller.pushAudio(new Float32Array(1_600).fill(0.25), 16_000)
    expect(screen.recordAudioRmsCalls).toHaveLength(1)
    expect(screen.recordAudioRmsCalls[0].rms).toBeCloseTo(0.25, 6)
    expect(screen.recordAudioRmsCalls[0].durationMs).toBeCloseTo(100, 6)

    context.controller.dispose()
  })

  it('inserts gesture markers, populates gestureShotThumbs, migrates markers across polish, sends turnShots + images, and clears thumbs on next start', async () => {
    const screen = new FakeScreenService()
    const shotBytes = new Uint8Array([0xff, 0xd8, 0xff, 0x01])
    screen.turn = {
      marked: true,
      frame: SCREEN_FRAME,
      error: null,
      gestureShots: [
        {
          badge: 1,
          appName: 'VS Code',
          windowTitle: 'App.tsx',
          data: shotBytes,
          thumbDataUrl: 'data:image/jpeg;base64,thumb1',
          voicedMsAtCapture: 500,
          capturedAtMs: 1_500
        }
      ],
      speech: {
        startedAtMs: 1_000,
        endedAtMs: 2_000,
        totalVoicedMs: 1_000
      }
    }

    const context = setup({
      screen,
      getTargetEditable: () => false,
      polishLlm: {
        async polish({ text }) {
          // Simulates LLM polish stripping markers or polishing plain transcript
          return text.replace('create prompt', 'Create a prompt')
        }
      }
    })
    context.transcriber.finalText = 'create prompt for this layout bug'
    context.actionClient.response = {
      status: 'ok',
      action: 'create_prompt',
      message: 'Prompt staged.',
      promptId: 'prompt-1',
      prompt: 'Fix the layout bug in [img 1]',
      shots: [
        {
          badge: 1,
          thumb: 'data:image/jpeg;base64,thumb1',
          appName: 'VS Code',
          windowTitle: 'App.tsx'
        }
      ],
      spokenResponse: null
    }

    await completeTurn(context)

    expect(context.actionClient.screenInputs).toEqual([])
    expect(context.actionClient.transcripts).toHaveLength(1)
    expect(context.actionClient.transcripts[0]).toContain('[img 1]')
    expect(context.actionClient.actOptions[0]).toMatchObject({
      selectedText: null,
      targetEditable: false,
      turnShots: [
        {
          badge: 1,
          appName: 'VS Code',
          windowTitle: 'App.tsx',
          dataBase64: Buffer.from(shotBytes).toString('base64'),
          thumbDataUrl: 'data:image/jpeg;base64,thumb1',
          voicedMsAtCapture: 500,
          capturedAtMs: 1_500
        }
      ],
      images: [
        { imageBase64: SCREEN_FRAME.imageBase64, mimeType: SCREEN_FRAME.mimeType },
        {
          imageBase64: Buffer.from(shotBytes).toString('base64'),
          mimeType: 'image/jpeg',
          label: 'gesture-screenshot-1.jpg'
        }
      ]
    })

    const acting = context.presenter.payloads.find((p) => p.phase === 'acting')
    expect(acting?.transcript).toContain('[img 1]')
    expect(acting?.gestureShotThumbs).toEqual({ 1: 'data:image/jpeg;base64,thumb1' })

    const result = context.presenter.payloads.at(-1)
    expect(result?.phase).toBe('result')
    expect(result?.message).toBeNull()
    expect(result?.spoken).toBeNull()
    expect(result?.skipSound).toBe(true)
    expect(result?.stagedPrompt).toEqual({
      promptId: 'prompt-1',
      text: 'Fix the layout bug in [img 1]',
      shots: [
        {
          badge: 1,
          thumb: 'data:image/jpeg;base64,thumb1',
          appName: 'VS Code',
          windowTitle: 'App.tsx'
        }
      ]
    })
    expect(result?.stagedDraft).toBeNull()
    expect(context.paste.pasted).toEqual([])

    // Staged prompt does NOT auto-hide after 2s or 120s
    await vi.advanceTimersByTimeAsync(120_000)
    expect(context.presenter.hidden).toBe(0)

    // Starting next turn clears gestureShotThumbs
    context.controller.start()
    expect(context.presenter.payloads.at(-1)?.gestureShotThumbs).toBeNull()
    context.controller.dispose()
  })

  it('latches targetEditable via attachTargetEditable and forwards to actionClient.act', async () => {
    const context = setup()
    context.controller.attachTargetEditable(false)
    await runTurn(context, {
      status: 'ok',
      action: 'open_app',
      message: 'Opening Notepad.'
    })

    expect(context.actionClient.actOptions.at(-1)).toEqual({
      selectedText: null,
      targetEditable: false
    })

    context.controller.start()
    context.controller.attachTargetEditable(true)
    context.controller.pushAudio(speech(1), 16_000)
    context.controller.stop()
    context.controller.audioEnded()
    await vi.advanceTimersByTimeAsync(0)

    expect(context.actionClient.actOptions.at(-1)).toEqual({
      selectedText: null,
      targetEditable: true
    })
    context.controller.dispose()
  })

  it('gates screen question fast-path, marked screen ask, look_at_screen, and gesture images when toggles.insertText is false', async () => {
    const screen = new FakeScreenService()
    const toggles: NativeActionToggles = {
      insertText: false,
      createPrompt: true,
      editText: true,
      openApp: true
    }
    const context = setup({
      screen,
      getActionToggles: () => toggles
    })

    // 1. Unmarked screen question fast-path skips capture and goes to /act
    context.transcriber.finalText = 'what is this?'
    context.actionClient.response = {
      status: 'ok',
      action: 'answer',
      message: 'Screen access is disabled.'
    }
    await completeTurn(context)
    expect(screen.captures).toBe(0)
    expect(context.actionClient.screenInputs).toEqual([])
    expect(context.actionClient.transcripts).toEqual(['what is this?'])

    // 2. look_at_screen response in finalize() does not capture screen when insertText is false
    context.transcriber.finalText = 'why is this failing'
    context.actionClient.response = {
      status: 'ok',
      action: 'look_at_screen',
      message: ''
    }
    await completeTurn(context)
    expect(screen.captures).toBe(0)
    expect(context.presenter.payloads.at(-1)?.phase).toBe('error')

    // 3. look_at_screen response in submitText() does not capture screen when insertText is false
    await context.controller.submitText('check my screen')
    expect(screen.captures).toBe(0)
    expect(context.presenter.payloads.at(-1)?.phase).toBe('error')

    // 4. gestureShots when insertText is false omits images from actionClient.act
    screen.turn = {
      marked: true,
      frame: SCREEN_FRAME,
      error: null,
      gestureShots: [
        {
          badge: 1,
          appName: 'Code',
          windowTitle: 'index.ts',
          data: new Uint8Array([1, 2, 3]),
          thumbDataUrl: 'data:image/jpeg;base64,thumb',
          voicedMsAtCapture: 400,
          capturedAtMs: 1_400
        }
      ],
      speech: { startedAtMs: 1_000, endedAtMs: 2_000, totalVoicedMs: 800 }
    }
    context.transcriber.finalText = 'create prompt'
    context.actionClient.response = {
      status: 'ok',
      action: 'create_prompt',
      message: 'Staged.',
      promptId: 'prompt-no-img',
      prompt: 'Prompt text',
      shots: []
    }
    await completeTurn(context)
    expect(context.actionClient.actOptions.at(-1)?.images).toBeUndefined()
    expect(context.actionClient.actOptions.at(-1)?.turnShots).toHaveLength(1)

    context.controller.dispose()
  })

  it('handles draft_reply in finalize and submitText, transitions editing -> updating -> editing on error, and clears on normal/edit_text responses', async () => {
    const onClearStagedDraft = vi.fn()
    const onClearStagedPrompt = vi.fn()
    const context = setup({
      getTargetEditable: () => true,
      onClearStagedDraft,
      onClearStagedPrompt
    })

    // 1. Voice draft_reply stages editing card with null message, null spoken, skipSound, and no auto-hide
    context.transcriber.finalText = 'reply saying sounds good'
    await runTurn(context, {
      status: 'ok',
      action: 'draft_reply',
      message: 'Draft staged.',
      draftId: 'draft-1',
      text: 'Sounds good!',
      spokenResponse: null
    })

    let last = context.presenter.payloads.at(-1)
    expect(last?.phase).toBe('result')
    expect(last?.message).toBeNull()
    expect(last?.spoken).toBeNull()
    expect(last?.skipSound).toBe(true)
    expect(last?.stagedDraft).toEqual({
      draftId: 'draft-1',
      text: 'Sounds good!',
      status: 'editing'
    })
    expect(last?.stagedPrompt).toBeNull()
    expect(context.controller.hasStagedCard()).toBe(true)
    expect(context.paste.pasted).toEqual([])

    await vi.advanceTimersByTimeAsync(120_000)
    expect(context.presenter.hidden).toBe(0)

    // 2. Typed follow-up transitions stagedDraft to 'updating', then reverts to 'editing' on error
    let actGate!: (res: ActionResponse) => void
    const origAct = context.actionClient.act.bind(context.actionClient)
    context.actionClient.act = vi.fn(
      () =>
        new Promise<ActionResponse>((resolve) => {
          actGate = resolve
        })
    )
    const pendingSubmit = context.controller.submitText('make it shorter')
    expect(context.presenter.payloads.at(-1)?.phase).toBe('acting')
    expect(context.presenter.payloads.at(-1)?.stagedDraft).toEqual({
      draftId: 'draft-1',
      text: 'Sounds good!',
      status: 'updating'
    })

    actGate({
      status: 'error',
      action: 'draft_reply',
      message: 'Model unavailable'
    })
    await pendingSubmit

    expect(context.presenter.payloads.at(-1)?.phase).toBe('error')
    expect(context.presenter.payloads.at(-1)?.stagedDraft).toEqual({
      draftId: 'draft-1',
      text: 'Sounds good!',
      status: 'editing'
    })

    // 3. Voice follow-up also transitions stagedDraft to 'updating' on start() and reverts on fail
    context.actionClient.act = origAct
    context.controller.start()
    expect(context.presenter.payloads.at(-1)?.stagedDraft?.status).toBe('updating')
    context.controller.stop()
    context.controller.audioEnded()
    await vi.advanceTimersByTimeAsync(0)
    // Empty samples -> fail -> reverted to editing
    expect(context.presenter.payloads.at(-1)?.phase).toBe('error')
    expect(context.presenter.payloads.at(-1)?.stagedDraft?.status).toBe('editing')

    // 4. Typed create_prompt replaces stagedDraft and fires onClearStagedDraft
    context.actionClient.response = {
      status: 'ok',
      action: 'create_prompt',
      message: 'Staged prompt.',
      promptId: 'prompt-2',
      prompt: 'Do the thing',
      shots: []
    }
    await context.controller.submitText('create a prompt instead')
    expect(onClearStagedDraft).toHaveBeenCalledTimes(1)
    expect(context.presenter.payloads.at(-1)?.stagedDraft).toBeNull()
    expect(context.presenter.payloads.at(-1)?.stagedPrompt).toEqual({
      promptId: 'prompt-2',
      text: 'Do the thing',
      shots: []
    })

    // 5. Normal edit_text clears stagedPrompt and pastes
    context.actionClient.response = {
      status: 'ok',
      action: 'edit_text',
      message: 'Updated.',
      text: 'Rewritten text'
    }
    await context.controller.submitText('rewrite this')
    expect(onClearStagedPrompt).toHaveBeenCalledTimes(1)
    expect(context.paste.pasted).toEqual(['Rewritten text'])
    expect(context.presenter.payloads.at(-1)?.stagedPrompt).toBeNull()
    expect(context.controller.hasStagedCard()).toBe(false)

    context.controller.dispose()
  })

  it('supports look_at_screen in submitText when insertText is enabled', async () => {
    const screen = new FakeScreenService()
    const context = setup({
      screen,
      getActionToggles: () => ({
        insertText: true,
        createPrompt: true,
        editText: true,
        openApp: true
      })
    })
    context.actionClient.response = {
      status: 'ok',
      action: 'look_at_screen',
      message: ''
    }

    await context.controller.submitText('what error is on my screen')

    expect(screen.captures).toBe(1)
    expect(context.actionClient.screenInputs).toEqual([
      {
        question: 'what error is on my screen',
        imageBase64: SCREEN_FRAME.imageBase64,
        marked: false
      }
    ])
    expect(context.presenter.payloads.at(-1)?.phase).toBe('result')
    expect(context.presenter.payloads.at(-1)?.message).toBe(
      context.actionClient.screenAnswer
    )

    context.controller.dispose()
  })

  it('preserves staged cards across dismissResults (for paste-follow) while clearing on cancel, dispose, and explicit dismiss methods', async () => {
    const onClearStagedPrompt = vi.fn()
    const onClearStagedDraft = vi.fn()
    const context = setup({
      restingEnabled: true,
      onClearStagedPrompt,
      onClearStagedDraft
    })

    // Stage prompt
    await runTurn(context, {
      status: 'ok',
      action: 'create_prompt',
      message: 'Staged.',
      promptId: 'prompt-follow',
      prompt: 'Follow this paste',
      shots: [{ badge: 1, thumb: 'data:image/jpeg;base64,abc' }]
    })
    expect(context.controller.hasStagedCard()).toBe(true)

    // Clicking outside -> dismissResults() collapses visually WITHOUT disarming or clearing
    context.controller.dismissResults()
    expect(context.controller.isVisible()).toBe(false)
    expect(context.presenter.collapsed).toBe(1)
    expect(context.controller.hasStagedCard()).toBe(true)
    expect(onClearStagedPrompt).not.toHaveBeenCalled()

    // Explicit dismiss with wrong id is ignored
    context.controller.dismissStagedPrompt('wrong-id')
    expect(context.controller.hasStagedCard()).toBe(true)
    expect(onClearStagedPrompt).not.toHaveBeenCalled()

    // Explicit dismiss with matching id clears stagedPrompt and fires callback
    context.controller.dismissStagedPrompt('prompt-follow')
    expect(context.controller.hasStagedCard()).toBe(false)
    expect(onClearStagedPrompt).toHaveBeenCalledTimes(1)
    expect(context.presenter.payloads.at(-1)?.stagedPrompt).toBeNull()

    // Stage draft, then verify cancel() clears and calls clear callbacks
    await runTurn(context, {
      status: 'ok',
      action: 'draft_reply',
      message: 'Drafted.',
      draftId: 'draft-cancel',
      text: 'Hello there'
    })
    expect(context.controller.hasStagedCard()).toBe(true)
    context.controller.cancel()
    expect(context.controller.hasStagedCard()).toBe(false)
    expect(onClearStagedDraft).toHaveBeenCalledTimes(1)

    // Stage prompt again, then verify dispose() clears and calls clear callbacks
    await runTurn(context, {
      status: 'ok',
      action: 'create_prompt',
      message: 'Staged.',
      promptId: 'prompt-dispose',
      prompt: 'Dispose check',
      shots: []
    })
    context.controller.dispose()
    expect(context.controller.hasStagedCard()).toBe(false)
    expect(onClearStagedPrompt).toHaveBeenCalledTimes(2)
  })

  it('starts main speech stream early on speech_ready stage, preserves matching streamId on result, and cancels on mismatch or cancel', async () => {
    const presenter = new FakePresenter()
    const startedStreams: Array<{ requestId: string; text: string }> = []
    const cancelledStreams: string[] = []
    let allowSpeech = true
    let resolveAct!: (res: ActionResponse) => void
    const deferredAct = () =>
      new Promise<ActionResponse>((resolve) => {
        resolveAct = resolve
      })

    const actionClient: ActionClient = {
      act: vi.fn(() => deferredAct()),
      confirm: vi.fn(async () => ({
        status: 'ok' as const,
        action: 'confirm',
        message: 'ok',
        dryRun: false
      })),
      undo: vi.fn(async () => ({
        status: 'ok' as const,
        action: 'undo',
        message: 'ok',
        dryRun: false
      })),
      askScreen: vi.fn(async () => ({ answer: 'Screen ok' }))
    }

    const controller = new NotchController({
      presenter,
      getTranscriber: () => new FakeTranscriber(),
      actionClient,
      paste: new FakePaste(),
      fileService: new FakeFileService(),
      restingEnabled: true,
      startSpeechStream: (requestId, text) => {
        if (!allowSpeech) return false
        startedStreams.push({ requestId, text })
        return true
      },
      cancelSpeechStream: (requestId) => {
        cancelledStreams.push(requestId)
      }
    })

    // 1. Matching early speech_ready -> reuses exact same speechStreamId on result
    const turnPromise = controller.submitText('hello there')
    controller.applyTurnStage({ kind: 'answering' })
    controller.applyTurnStage({ kind: 'speech_ready', text: 'Here is a short update.' })

    expect(startedStreams).toEqual([
      { requestId: 'main-speech-1', text: 'Here is a short update.' }
    ])
    expect(presenter.payloads.at(-1)?.phase).toBe('acting')
    expect(presenter.payloads.at(-1)?.speechStreamId).toBe('main-speech-1')

    controller.applyTurnStage({ kind: 'answering' })
    expect(presenter.payloads.at(-1)?.speechStreamId).toBe('main-speech-1')

    resolveAct({
      status: 'ok',
      action: 'answer',
      message: 'Detailed written answer.',
      spokenResponse: 'Here is a short update.',
      dryRun: true
    })
    await turnPromise

    const resultPayload = presenter.payloads.at(-1)
    expect(resultPayload?.phase).toBe('result')
    expect(resultPayload?.speechStreamId).toBe('main-speech-1')
    expect(startedStreams).toHaveLength(1)
    expect(cancelledStreams).toEqual([])

    // 2. Mismatched spokenResponse cancels early stream and starts final stream
    const mismatchTurn = controller.submitText('read verbatim')
    controller.applyTurnStage({ kind: 'speech_ready', text: 'Short line' })
    expect(startedStreams).toHaveLength(2)
    resolveAct({
      status: 'ok',
      action: 'answer',
      message: 'Exact full text.',
      spokenResponse: 'Exact full text.',
      dryRun: true
    })
    await mismatchTurn

    expect(cancelledStreams).toEqual(['main-speech-2'])
    expect(startedStreams.at(-1)).toEqual({
      requestId: 'main-speech-3',
      text: 'Exact full text.'
    })
    expect(presenter.payloads.at(-1)?.speechStreamId).toBe('main-speech-3')

    // 3. Cancel during acting cancels active early stream
    const cancelledTurn = controller.submitText('abort me')
    controller.applyTurnStage({ kind: 'speech_ready', text: 'Will be aborted' })
    controller.cancel()
    expect(cancelledStreams).toContain('main-speech-4')
    resolveAct({ status: 'ok', action: 'answer', message: 'Late', spokenResponse: 'Late', dryRun: true })
    await cancelledTurn

    // 4. Disabled agent voice omits speechStreamId
    allowSpeech = false
    const mutedTurn = controller.submitText('muted')
    controller.applyTurnStage({ kind: 'speech_ready', text: 'Should not play' })
    expect(presenter.payloads.at(-1)?.speechStreamId ?? null).toBeNull()
    resolveAct({ status: 'ok', action: 'answer', message: 'Muted ok', spokenResponse: 'Muted ok', dryRun: true })
    await mutedTurn
    expect(presenter.payloads.at(-1)?.speechStreamId ?? null).toBeNull()

    controller.dispose()
  })

  it('preserves gestureShotThumbs on result and error across normal, create_prompt, draft_reply, and askScreen, and clears on start/dismissResults/dispose', async () => {
    const shotBytes = new Uint8Array([0xff, 0xd8, 0xff, 0x02])
    const expectedThumbs = { 1: 'data:image/jpeg;base64,thumb-keep' }
    const makeGestureTurn = (): ScreenTurn => ({
      marked: true,
      frame: SCREEN_FRAME,
      error: null,
      gestureShots: [
        {
          badge: 1,
          appName: 'Code',
          windowTitle: 'index.ts',
          data: shotBytes,
          thumbDataUrl: expectedThumbs[1],
          voicedMsAtCapture: 400,
          capturedAtMs: 1_200
        }
      ],
      speech: { startedAtMs: 1_000, endedAtMs: 2_000, totalVoicedMs: 1_000 }
    })

    // 1. Normal answer keeps gestureShotThumbs on result, cleared on dismissResults
    const screen1 = new FakeScreenService()
    screen1.turn = makeGestureTurn()
    const ctx1 = setup({ screen: screen1 })
    ctx1.transcriber.finalText = 'explain this button'
    ctx1.actionClient.response = {
      status: 'ok',
      action: 'answer',
      message: 'That button in [img 1] submits the form.',
      spokenResponse: 'It submits the form.'
    }
    await completeTurn(ctx1)
    expect(ctx1.presenter.payloads.at(-1)?.phase).toBe('result')
    expect(ctx1.presenter.payloads.at(-1)?.gestureShotThumbs).toEqual(expectedThumbs)
    ctx1.controller.dismissResults()
    ctx1.controller.start()
    expect(ctx1.presenter.payloads.at(-1)?.gestureShotThumbs).toBeNull()
    ctx1.controller.dispose()

    // 2. create_prompt keeps gestureShotThumbs on result
    const screen2 = new FakeScreenService()
    screen2.turn = makeGestureTurn()
    const ctx2 = setup({ screen: screen2 })
    ctx2.transcriber.finalText = 'create prompt for this'
    ctx2.actionClient.response = {
      status: 'ok',
      action: 'create_prompt',
      message: 'Prompt staged.',
      promptId: 'p-1',
      prompt: 'Fix [img 1]',
      shots: [{ badge: 1, thumb: expectedThumbs[1], appName: 'Code', windowTitle: 'index.ts' }],
      spokenResponse: null
    }
    await completeTurn(ctx2)
    expect(ctx2.presenter.payloads.at(-1)?.phase).toBe('result')
    expect(ctx2.presenter.payloads.at(-1)?.gestureShotThumbs).toEqual(expectedThumbs)
    ctx2.controller.start()
    expect(ctx2.presenter.payloads.at(-1)?.gestureShotThumbs).toBeNull()
    ctx2.controller.dispose()

    // 3. draft_reply keeps gestureShotThumbs on result
    const screen3 = new FakeScreenService()
    screen3.turn = makeGestureTurn()
    const ctx3 = setup({ screen: screen3 })
    ctx3.transcriber.finalText = 'draft a reply to this'
    ctx3.actionClient.response = {
      status: 'ok',
      action: 'draft_reply',
      message: 'Draft staged.',
      draftId: 'd-1',
      text: 'Reply referencing [img 1]',
      spokenResponse: null
    }
    await completeTurn(ctx3)
    expect(ctx3.presenter.payloads.at(-1)?.phase).toBe('result')
    expect(ctx3.presenter.payloads.at(-1)?.gestureShotThumbs).toEqual(expectedThumbs)
    ctx3.controller.dispose()

    // 4. look_at_screen -> askScreen keeps gestureShotThumbs on acting and result
    const screen4 = new FakeScreenService()
    screen4.turn = makeGestureTurn()
    const ctx4 = setup({ screen: screen4 })
    ctx4.transcriber.finalText = 'what is wrong here'
    ctx4.actionClient.response = {
      status: 'ok',
      action: 'look_at_screen',
      message: 'Looking.'
    }
    vi.spyOn(ctx4.actionClient, 'askScreen').mockResolvedValue({
      answer: 'There is an error badge in [img 1].',
      spokenResponse: 'There is an error badge.'
    })
    await completeTurn(ctx4)
    expect(ctx4.presenter.payloads.at(-1)?.phase).toBe('result')
    expect(ctx4.presenter.payloads.at(-1)?.gestureShotThumbs).toEqual(expectedThumbs)
    ctx4.controller.dispose()

    // 5. Error response keeps gestureShotThumbs on error
    const screen5 = new FakeScreenService()
    screen5.turn = makeGestureTurn()
    const ctx5 = setup({ screen: screen5 })
    ctx5.transcriber.finalText = 'explain this'
    ctx5.actionClient.response = {
      status: 'error',
      action: 'answer',
      message: 'Something failed.'
    }
    await completeTurn(ctx5)
    expect(ctx5.presenter.payloads.at(-1)?.phase).toBe('error')
    expect(ctx5.presenter.payloads.at(-1)?.gestureShotThumbs).toEqual(expectedThumbs)
    ctx5.controller.dispose()
  })

  it('bounds awaitScreenTurn with a drawing-aware timeout instead of hanging when hasDrawing() is true', async () => {
    const cancelSpy = vi.fn()
    const hangingScreen: ScreenService = {
      hasDrawing: () => true,
      begin: () => {},
      finish: () => new Promise<ScreenTurn>(() => {}),
      capture: async () => SCREEN_FRAME,
      cancel: cancelSpy
    }
    const ctx = setup({ screen: hangingScreen as unknown as FakeScreenService })
    ctx.transcriber.finalText = 'what is this'
    ctx.controller.start()
    ctx.controller.pushAudio(new Float32Array([0.1, 0.2]), 16_000)
    ctx.controller.stop()

    // At 3700ms (700ms endFallbackMs + 3000ms normal timeout) a drawing turn is still allowed time
    await vi.advanceTimersByTimeAsync(4_200)
    expect(cancelSpy).not.toHaveBeenCalled()

    // Past 8000ms drawing-aware timeout (700 + 8000 = 8700ms) it cancels instead of hanging forever
    await vi.advanceTimersByTimeAsync(5_000)
    await Promise.resolve()
    await Promise.resolve()
    expect(cancelSpy).toHaveBeenCalledTimes(1)
    expect(ctx.presenter.payloads.at(-1)?.phase).toBe('result')
    ctx.controller.dispose()
  })
})
