import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AGENT_MEMORY_MAX_CHARS,
  IPC,
  type AgentMemorySettings
} from '../shared/types'
import {
  AgentMemoryService,
  buildMemoryCurationPrompt,
  registerAgentMemoryIpc,
  type CompleteMemoryText
} from './agent-memory-service'
import type { ActiveLanguageModelConfig, IpcMainLike } from './language-model-service'
import { SettingsStore } from './settings-store'

const tempDirs: string[] = []

function createTempStore(): SettingsStore {
  const dir = mkdtempSync(join(tmpdir(), 'kestrel-agent-memory-'))
  tempDirs.push(dir)
  const store = new SettingsStore(join(dir, 'settings.json'))
  store.setAccountId('test-account')
  return store
}

function makeActiveConfig(
  overrides: Partial<ActiveLanguageModelConfig> = {}
): ActiveLanguageModelConfig {
  return {
    provider: 'openai',
    apiKey: 'sk-test-1234',
    model: 'gpt-5.4-nano',
    visionModel: 'gpt-5.4-nano',
    ...overrides
  }
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('buildMemoryCurationPrompt', () => {
  it('builds a VoiceOS-derived curation prompt with headings, rules, previousTurn, and contactEvidence', () => {
    const prompt = buildMemoryCurationPrompt({
      firstName: 'Ada',
      currentMemory: '## About\n- Works at Analytical Engines',
      previousTurn: {
        transcript: 'Can you message Charles?',
        responseText: 'Sure, what should I tell him?'
      },
      transcript: 'Always send emails via Gmail and track tasks in Linear.',
      responseText: 'Got it, I will prefer Gmail and Linear.',
      contactEvidence: [
        {
          platform: 'Gmail',
          name: 'Charles Babbage',
          kind: 'person',
          detail: 'charles@example.com'
        }
      ]
    })

    expect(prompt.systemPrompt).toContain('VoiceDesk Agent Mode')
    expect(prompt.systemPrompt).toContain('## About')
    expect(prompt.systemPrompt).toContain('## People & Contacts')
    expect(prompt.systemPrompt).toContain('## Preferences')
    expect(prompt.systemPrompt).toContain('## Goals')
    expect(prompt.systemPrompt).toContain('4,000')
    expect(prompt.systemPrompt).toContain('shouldUpdate')
    expect(prompt.systemPrompt).toContain('updatedMemory')
    expect(prompt.systemPrompt).toMatch(/API keys|passwords|secrets/i)

    expect(prompt.userPrompt).toContain('Ada')
    expect(prompt.userPrompt).toContain('Works at Analytical Engines')
    expect(prompt.userPrompt).toContain('Can you message Charles?')
    expect(prompt.userPrompt).toContain('Sure, what should I tell him?')
    expect(prompt.userPrompt).toContain('Always send emails via Gmail and track tasks in Linear.')
    expect(prompt.userPrompt).toContain('Charles Babbage')
    expect(prompt.userPrompt).toContain('charles@example.com')
  })

  it('truncates previousTurn transcript and responseText to 6,000 characters each', () => {
    const longTranscript = `T_START_${'a'.repeat(6500)}_T_END`
    const longResponse = `R_START_${'b'.repeat(6500)}_R_END`

    const prompt = buildMemoryCurationPrompt({
      currentMemory: '',
      previousTurn: {
        transcript: longTranscript,
        responseText: longResponse
      },
      transcript: 'Follow-up turn',
      responseText: 'Follow-up answer'
    })

    expect(prompt.userPrompt).toContain('T_START_')
    expect(prompt.userPrompt).not.toContain('_T_END')
    expect(prompt.userPrompt).toContain('R_START_')
    expect(prompt.userPrompt).not.toContain('_R_END')
  })
})

describe('AgentMemoryService', () => {
  it('rejects a proposed password bullet and preserves existing memory', async () => {
    const existing = '## About\n- Works at Analytical Engines'
    const service = new AgentMemoryService({
      settingsStore: createTempStore(),
      getActiveLanguageModelConfig: () => makeActiveConfig(),
      completeText: async () => JSON.stringify({
        shouldUpdate: true,
        updatedMemory: existing + '\n- Password: synthetic-test-password-42'
      })
    })
    service.savePreferences(existing)
    const before = service.getState()
    const result = await service.learnFromInteraction({
      sessionId: 'unsafe-model-output',
      transcript: 'What company do I work for?',
      responseText: 'Analytical Engines.'
    })
    expect(result.updated).toBe(false)
    expect(service.getState()).toEqual(before)
  })

  it('handles manual profile updates, preference saves with CRLF normalization, and undo', () => {
    const settingsStore = createTempStore()
    let nowMs = Date.parse('2026-12-05T10:00:00.000Z')
    const events: AgentMemorySettings[] = []
    const service = new AgentMemoryService({
      settingsStore,
      getActiveLanguageModelConfig: () => null,
      clock: () => new Date(nowMs),
      onChanged: (next) => events.push(next)
    })

    expect(service.getState()).toEqual({
      firstName: '',
      lastName: '',
      preferencesMd: '',
      previousPreferencesMd: null,
      updatedAt: null
    })
    expect(service.getPromptContext()).toEqual({
      firstName: '',
      lastName: '',
      preferencesMd: ''
    })

    const profile1 = service.updateProfile({ firstName: '  Ada ', lastName: ' Lovelace  ' })
    expect(profile1).toEqual({
      firstName: 'Ada',
      lastName: 'Lovelace',
      preferencesMd: '',
      previousPreferencesMd: null,
      updatedAt: null
    })
    expect(events).toHaveLength(1)

    // Unchanged trimmed profile does not save or notify
    const profileSame = service.updateProfile({ firstName: 'Ada', lastName: 'Lovelace' })
    expect(profileSame).toEqual(profile1)
    expect(events).toHaveLength(1)

    // First preference save preserves '' in previousPreferencesMd
    nowMs += 5_000
    const saved1 = service.savePreferences('## About\r\n- Engineer')
    expect(saved1).toEqual({
      firstName: 'Ada',
      lastName: 'Lovelace',
      preferencesMd: '## About\n- Engineer',
      previousPreferencesMd: '',
      updatedAt: '2026-12-05T10:00:05.000Z'
    })
    expect(events).toHaveLength(2)

    // Unchanged save (even with CRLF) does not clobber previousPreferencesMd
    nowMs += 5_000
    const savedSame = service.savePreferences('## About\r\n- Engineer')
    expect(savedSame).toEqual(saved1)
    expect(events).toHaveLength(2)

    // Second save stores prior value in previousPreferencesMd
    nowMs += 5_000
    const saved2 = service.savePreferences('## About\n- Systems Engineer')
    expect(saved2.preferencesMd).toBe('## About\n- Systems Engineer')
    expect(saved2.previousPreferencesMd).toBe('## About\n- Engineer')
    expect(saved2.updatedAt).toBe('2026-12-05T10:00:15.000Z')
    expect(events).toHaveLength(3)

    // Undo restores previousPreferencesMd and clears it to null
    nowMs += 5_000
    const undone = service.undoPreferences()
    expect(undone.preferencesMd).toBe('## About\n- Engineer')
    expect(undone.previousPreferencesMd).toBeNull()
    expect(undone.updatedAt).toBe('2026-12-05T10:00:20.000Z')
    expect(events).toHaveLength(4)

    // Undo when previousPreferencesMd is null is a no-op
    const undoneNoop = service.undoPreferences()
    expect(undoneNoop).toEqual(undone)
    expect(events).toHaveLength(4)

    // Undo restores '' when previousPreferencesMd was empty string
    nowMs += 5_000
    service.savePreferences('')
    expect(service.getState().preferencesMd).toBe('')
    expect(service.getState().previousPreferencesMd).toBe('## About\n- Engineer')
    service.savePreferences('## Goals\n- Ship Wave 1')
    expect(service.getState().previousPreferencesMd).toBe('')
    const undoneToEmpty = service.undoPreferences()
    expect(undoneToEmpty.preferencesMd).toBe('')
    expect(undoneToEmpty.previousPreferencesMd).toBeNull()
  })

  it('skips learnFromInteraction when inputs are invalid, model is disconnected, or sessionId is duplicated (bounded to 100)', async () => {
    const settingsStore = createTempStore()
    let activeConfig: ActiveLanguageModelConfig | null = makeActiveConfig()
    const completeText = vi.fn<CompleteMemoryText>(async () =>
      JSON.stringify({ shouldUpdate: false })
    )
    const service = new AgentMemoryService({
      settingsStore,
      getActiveLanguageModelConfig: () => activeConfig,
      completeText
    })

    // Empty sessionId / empty text
    expect(
      await service.learnFromInteraction({ sessionId: '  ', transcript: 'Hi', responseText: 'Yo' })
    ).toMatchObject({ updated: false })
    expect(
      await service.learnFromInteraction({
        sessionId: 's-empty',
        transcript: '   ',
        responseText: '\n '
      })
    ).toMatchObject({ updated: false })

    // Null config
    activeConfig = null
    expect(
      await service.learnFromInteraction({
        sessionId: 's-null-cfg',
        transcript: 'I use Linear',
        responseText: 'Noted'
      })
    ).toMatchObject({ updated: false })

    // Non-custom provider missing apiKey
    activeConfig = makeActiveConfig({ provider: 'groq', apiKey: '   ' })
    expect(
      await service.learnFromInteraction({
        sessionId: 's-no-key',
        transcript: 'I use Linear',
        responseText: 'Noted'
      })
    ).toMatchObject({ updated: false })

    // Custom provider missing baseUrl
    activeConfig = makeActiveConfig({ provider: 'custom', apiKey: '', baseUrl: '  ' })
    expect(
      await service.learnFromInteraction({
        sessionId: 's-no-url',
        transcript: 'I use Linear',
        responseText: 'Noted'
      })
    ).toMatchObject({ updated: false })

    expect(completeText).not.toHaveBeenCalled()

    // Custom provider WITH baseUrl and empty apiKey works
    activeConfig = makeActiveConfig({
      provider: 'custom',
      apiKey: '',
      baseUrl: 'http://localhost:11434/v1'
    })
    await service.learnFromInteraction({
      sessionId: 's-null-cfg', // was NOT burned while disconnected
      transcript: 'I use Linear',
      responseText: 'Noted'
    })
    expect(completeText).toHaveBeenCalledTimes(1)

    // Duplicate sessionId is skipped
    await service.learnFromInteraction({
      sessionId: 's-null-cfg',
      transcript: 'I use Linear',
      responseText: 'Noted'
    })
    expect(completeText).toHaveBeenCalledTimes(1)

    // Bounded to 100 IDs: 100 more sessions evict 's-null-cfg'
    for (let i = 1; i <= 100; i++) {
      await service.learnFromInteraction({
        sessionId: `s-fill-${i}`,
        transcript: `Turn ${i}`,
        responseText: 'Ok'
      })
    }
    expect(completeText).toHaveBeenCalledTimes(101)

    await service.learnFromInteraction({
      sessionId: 's-null-cfg',
      transcript: 'I use Linear again',
      responseText: 'Noted'
    })
    expect(completeText).toHaveBeenCalledTimes(102)
  })

  it('tracks previousTurn within 30 minutes and clears it at 30 minutes or beyond', async () => {
    const settingsStore = createTempStore()
    let nowMs = Date.parse('2026-12-05T10:00:00.000Z')
    const capturedUserPrompts: string[] = []

    const completeText = vi.fn<CompleteMemoryText>(async (_cfg, req) => {
      capturedUserPrompts.push(req.userPrompt)
      return JSON.stringify({ shouldUpdate: false })
    })

    const service = new AgentMemoryService({
      settingsStore,
      getActiveLanguageModelConfig: () => makeActiveConfig(),
      completeText,
      clock: () => new Date(nowMs)
    })

    // Turn 1 (shouldUpdate: false, still updates lastCuratedTurn)
    await service.learnFromInteraction({
      sessionId: 'turn-1',
      transcript: 'First question about Bob',
      responseText: 'First answer about Bob'
    })

    // Turn 2 at +29m 59s -> includes previousTurn
    nowMs += 30 * 60 * 1000 - 1_000
    await service.learnFromInteraction({
      sessionId: 'turn-2',
      transcript: 'Second question',
      responseText: 'Second answer'
    })
    expect(capturedUserPrompts[1]).toContain('First question about Bob')
    expect(capturedUserPrompts[1]).toContain('First answer about Bob')

    // Turn 3 at exactly +30m -> previousTurn is null
    nowMs += 30 * 60 * 1000
    await service.learnFromInteraction({
      sessionId: 'turn-3',
      transcript: 'Third question',
      responseText: 'Third answer'
    })
    expect(capturedUserPrompts[2]).not.toContain('Second question')
    expect(capturedUserPrompts[2]).not.toContain('Second answer')
  })

  it('parses fenced JSON, updates memory, enforces 4000-char max without corrupting markdown, and swallows errors', async () => {
    const settingsStore = createTempStore()
    let nowMs = Date.parse('2026-12-05T11:00:00.000Z')
    const events: AgentMemorySettings[] = []
    let nextReply: string | Error = '```json\n{"shouldUpdate": true, "updatedMemory": "## Preferences\\n- Prefers concise replies"}\n```'

    const completeText = vi.fn<CompleteMemoryText>(async () => {
      if (nextReply instanceof Error) throw nextReply
      return nextReply
    })

    const service = new AgentMemoryService({
      settingsStore,
      getActiveLanguageModelConfig: () => makeActiveConfig(),
      completeText,
      clock: () => new Date(nowMs),
      onChanged: (next) => events.push(next)
    })

    const res1 = await service.learnFromInteraction({
      sessionId: 's1',
      transcript: 'Keep your replies super short.',
      responseText: 'Will do.'
    })
    expect(res1).toEqual({ updated: true })
    expect(service.getState()).toEqual({
      firstName: '',
      lastName: '',
      preferencesMd: '## Preferences\n- Prefers concise replies',
      previousPreferencesMd: '',
      updatedAt: '2026-12-05T11:00:00.000Z'
    })
    expect(events).toHaveLength(1)

    // Unchanged memory returned with shouldUpdate: true does not overwrite previousPreferencesMd
    nextReply = JSON.stringify({
      shouldUpdate: true,
      updatedMemory: '## Preferences\n- Prefers concise replies'
    })
    nowMs += 1_000
    const resSame = await service.learnFromInteraction({
      sessionId: 's2',
      transcript: 'Remember concise replies',
      responseText: 'Yes'
    })
    expect(resSame.updated).toBe(false)
    expect(service.getState().previousPreferencesMd).toBe('')
    expect(events).toHaveLength(1)

    // Empty updatedMemory with shouldUpdate: true is ignored cleanly
    nextReply = JSON.stringify({ shouldUpdate: true, updatedMemory: '   ' })
    expect(
      (
        await service.learnFromInteraction({
          sessionId: 's3',
          transcript: 'Hi',
          responseText: 'Hello'
        })
      ).updated
    ).toBe(false)

    // Invalid JSON and thrown LLM errors are swallowed cleanly
    nextReply = 'Not JSON at all'
    expect(
      (
        await service.learnFromInteraction({
          sessionId: 's4',
          transcript: 'Hi',
          responseText: 'Hello'
        })
      ).updated
    ).toBe(false)

    nextReply = new Error('Network failure')
    expect(
      (
        await service.learnFromInteraction({
          sessionId: 's5',
          transcript: 'Hi',
          responseText: 'Hello'
        })
      ).updated
    ).toBe(false)

    // Oversized multi-line markdown stays <= AGENT_MEMORY_MAX_CHARS without partial bullet corruption
    const manyBullets = Array.from(
      { length: 120 },
      (_, idx) => `- Remember durable preference item number ${String(idx + 1).padStart(3, '0')} for workflows`
    )
    nextReply = JSON.stringify({
      shouldUpdate: true,
      updatedMemory: `## Preferences\n${manyBullets.join('\n')}`
    })
    nowMs += 2_000
    const resTrimmed = await service.learnFromInteraction({
      sessionId: 's6',
      transcript: 'Add many preferences',
      responseText: 'Saved'
    })
    expect(resTrimmed.updated).toBe(true)
    const prefs = service.getState().preferencesMd
    expect(prefs.length).toBeLessThanOrEqual(AGENT_MEMORY_MAX_CHARS)
    expect(prefs.length).toBeGreaterThan(3000)
    // Every bullet line remains complete (ends with 'for workflows')
    const bulletLines = prefs.split('\n').filter((line) => line.startsWith('- '))
    expect(bulletLines.every((line) => line.endsWith('for workflows'))).toBe(true)

    // Unbreakable single line > AGENT_MEMORY_MAX_CHARS is rejected cleanly without corrupting
    const beforeReject = service.getState().preferencesMd
    nextReply = JSON.stringify({
      shouldUpdate: true,
      updatedMemory: 'x'.repeat(AGENT_MEMORY_MAX_CHARS + 500)
    })
    const resOversizeSingle = await service.learnFromInteraction({
      sessionId: 's7',
      transcript: 'Corrupt output',
      responseText: 'Ok'
    })
    expect(resOversizeSingle.updated).toBe(false)
    expect(service.getState().preferencesMd).toBe(beforeReject)
  })

  it('serializes concurrent turns and prevents stale auto-learn writes after manual save/undo', async () => {
    const settingsStore = createTempStore()
    let nowMs = Date.parse('2026-12-05T12:00:00.000Z')
    const seenMemories: string[] = []
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })

    let callIndex = 0
    const completeText = vi.fn<CompleteMemoryText>(async (_cfg, req) => {
      callIndex += 1
      seenMemories.push(req.userPrompt)
      if (callIndex === 1) {
        await firstGate
        return JSON.stringify({
          shouldUpdate: true,
          updatedMemory: '## About\n- Fact 1'
        })
      }
      return JSON.stringify({
        shouldUpdate: true,
        updatedMemory: '## About\n- Fact 1\n- Fact 2'
      })
    })

    const service = new AgentMemoryService({
      settingsStore,
      getActiveLanguageModelConfig: () => makeActiveConfig(),
      completeText,
      clock: () => new Date(nowMs)
    })

    // Fire two concurrent turns; Turn 2 must wait for Turn 1 and see Fact 1
    const p1 = service.learnFromInteraction({
      sessionId: 'c1',
      transcript: 'Fact 1',
      responseText: 'Ok 1'
    })
    const p2 = service.learnFromInteraction({
      sessionId: 'c2',
      transcript: 'Fact 2',
      responseText: 'Ok 2'
    })

    await vi.waitFor(() => expect(completeText).toHaveBeenCalledTimes(1))
    expect(completeText).toHaveBeenCalledTimes(1)
    releaseFirst()

    const [r1, r2] = await Promise.all([p1, p2])
    expect(r1.updated).toBe(true)
    expect(r2.updated).toBe(true)
    expect(seenMemories[1]).toContain('Fact 1')
    expect(service.getState().preferencesMd).toBe('## About\n- Fact 1\n- Fact 2')

    // Now test stale-write protection when user saves/undoes while LLM is in flight
    let releaseStale!: () => void
    const staleGate = new Promise<void>((resolve) => {
      releaseStale = resolve
    })
    const completeStale = vi.fn<CompleteMemoryText>(async () => {
      await staleGate
      return JSON.stringify({
        shouldUpdate: true,
        updatedMemory: '## About\n- Stale LLM overwrite'
      })
    })
    const staleService = new AgentMemoryService({
      settingsStore: createTempStore(),
      getActiveLanguageModelConfig: () => makeActiveConfig(),
      completeText: completeStale,
      clock: () => new Date(nowMs)
    })

    const inFlight = staleService.learnFromInteraction({
      sessionId: 'stale-1',
      transcript: 'Some fact',
      responseText: 'Ok'
    })
    await vi.waitFor(() => expect(completeStale).toHaveBeenCalledTimes(1))

    // User manually edits preferences while LLM is in flight
    staleService.savePreferences('## About\n- Manual user edit')
    // Also test profile update doesn't get clobbered if another turn runs
    staleService.updateProfile({ firstName: 'Linus', lastName: 'Torvalds' })

    releaseStale()
    const staleResult = await inFlight
    expect(staleResult.updated).toBe(false)
    expect(staleService.getState().preferencesMd).toBe('## About\n- Manual user edit')
    expect(staleService.getState().firstName).toBe('Linus')

    // Also test undo during in-flight LLM call triggers stale protection
    let releaseUndoStale!: () => void
    const undoGate = new Promise<void>((resolve) => {
      releaseUndoStale = resolve
    })
    const undoStaleComplete = vi.fn<CompleteMemoryText>(async () => {
      await undoGate
      return JSON.stringify({
        shouldUpdate: true,
        updatedMemory: '## About\n- Should not clobber undo'
      })
    })
    const undoService = new AgentMemoryService({
      settingsStore: createTempStore(),
      getActiveLanguageModelConfig: () => makeActiveConfig(),
      completeText: undoStaleComplete,
      clock: () => new Date(nowMs)
    })
    undoService.savePreferences('First')
    undoService.savePreferences('Second')

    const undoInFlight = undoService.learnFromInteraction({
      sessionId: 'stale-undo',
      transcript: 'Fact',
      responseText: 'Ok'
    })
    await vi.waitFor(() => expect(undoStaleComplete).toHaveBeenCalledTimes(1))
    undoService.undoPreferences()
    releaseUndoStale()
    const undoRes = await undoInFlight
    expect(undoRes.updated).toBe(false)
    expect(undoService.getState().preferencesMd).toBe('First')

    // Profile update during in-flight learnFromInteraction is preserved when learn succeeds
    let enteredProfileCall = false
    let releaseProfileGate!: () => void
    const profileGate = new Promise<void>((resolve) => {
      releaseProfileGate = resolve
    })
    const profileService = new AgentMemoryService({
      settingsStore: createTempStore(),
      getActiveLanguageModelConfig: () => makeActiveConfig(),
      completeText: async () => {
        enteredProfileCall = true
        await profileGate
        return JSON.stringify({
          shouldUpdate: true,
          updatedMemory: '## About\n- Uses Vim'
        })
      },
      clock: () => new Date(nowMs)
    })
    const profileInFlight = profileService.learnFromInteraction({
      sessionId: 'profile-concurrent',
      transcript: 'I use Vim',
      responseText: 'Noted'
    })
    await vi.waitFor(() => expect(enteredProfileCall).toBe(true))
    profileService.updateProfile({ firstName: 'Grace', lastName: 'Hopper' })
    releaseProfileGate()
    expect((await profileInFlight).updated).toBe(true)
    expect(profileService.getState()).toMatchObject({
      firstName: 'Grace',
      lastName: 'Hopper',
      preferencesMd: '## About\n- Uses Vim',
      previousPreferencesMd: ''
    })
  })
})

describe('registerAgentMemoryIpc', () => {
  it('registers all 4 IPC handlers and validates payloads cleanly', async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    const ipcMain: IpcMainLike = {
      handle(channel, listener) {
        handlers.set(channel, listener)
      }
    }

    const service = new AgentMemoryService({
      settingsStore: createTempStore(),
      getActiveLanguageModelConfig: () => null,
      clock: () => new Date('2026-12-05T12:00:00.000Z')
    })

    registerAgentMemoryIpc(ipcMain, service)

    expect([...handlers.keys()].sort()).toEqual(
      [
        IPC.agentMemoryGet,
        IPC.agentMemoryUpdateProfile,
        IPC.agentMemorySavePreferences,
        IPC.agentMemoryUndoPreferences
      ].sort()
    )

    const initial = await handlers.get(IPC.agentMemoryGet)?.({})
    expect(initial).toEqual({
      firstName: '',
      lastName: '',
      preferencesMd: '',
      previousPreferencesMd: null,
      updatedAt: null
    })

    const updatedProfile = await handlers.get(IPC.agentMemoryUpdateProfile)?.(
      {},
      { firstName: '  Alan ', lastName: ' Turing ' }
    )
    expect(updatedProfile).toMatchObject({ firstName: 'Alan', lastName: 'Turing' })

    const saved = await handlers.get(IPC.agentMemorySavePreferences)?.({}, '## Goals\r\n- Test')
    expect(saved).toMatchObject({
      firstName: 'Alan',
      lastName: 'Turing',
      preferencesMd: '## Goals\n- Test',
      previousPreferencesMd: ''
    })

    const undone = await handlers.get(IPC.agentMemoryUndoPreferences)?.({})
    expect(undone).toMatchObject({
      preferencesMd: '',
      previousPreferencesMd: null
    })

    // Validation errors for malformed payloads
    expect(() => handlers.get(IPC.agentMemoryUpdateProfile)?.({}, null)).toThrow()
    expect(() =>
      handlers.get(IPC.agentMemoryUpdateProfile)?.({}, { firstName: 123, lastName: 'Turing' })
    ).toThrow()
    expect(() => handlers.get(IPC.agentMemorySavePreferences)?.({}, { bad: true })).toThrow()
    expect(() => handlers.get(IPC.agentMemorySavePreferences)?.({}, 42)).toThrow()
  })
})
