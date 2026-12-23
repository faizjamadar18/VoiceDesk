/**
 * Tests for AssistantService's Composio integration surface.
 *
 * The Composio integration is faked as a structurally-typed object cast to the
 * real type, so these tests never import Electron or the Composio SDK; they
 * never touch the network.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SpellingEntry } from '../../shared/dictation'
import {
  DEFAULT_NATIVE_ACTION_TOGGLES,
  type AgentContactEvidence,
  type AgentMemoryContext,
  type HistoryRecord,
  type NativeActionToggles,
  type NewHistoryRecord
} from '../../shared/types'
import type { SqliteHistoryStore } from '../history/sqlite-store'
import {
  LANGUAGE_MODEL_NOT_CONNECTED_MESSAGE,
  type ActiveLanguageModelConfig
} from '../language-model-service'
import { clearProviderLatches } from '../language-providers'
import {
  getIntegrationToolMapping,
  shouldToolRequireConfirmation
} from '../../shared/integration-actions'
import { createCalendarTools } from './composio/calendar'
import { createDriveTools } from './composio/drive'
import { createGmailTools } from './composio/gmail'
import type { ComposioIntegration } from './composio/integration'
import { createNotionTools } from './composio/notion'
import { createSlackTools } from './composio/slack'
import type { ComposioStatus } from './composio/types'
import { GroqPlanner, RulePlanner } from './planner'
import { ToolRegistry } from './registry'
import { WindowsActionExecutor, planAction } from './actions'
import { WindowsAppCatalog } from './app-catalog'
import { PromptInsertService, type TurnShot } from './prompt-insert'
import {
  AssistantService,
  emptyIntegrationsStatus,
  extractContactEvidence,
  validateArguments
} from './service'
import { CreatePromptTool, DraftReplyTool, EditTextTool, OpenAppTool } from './tools'
import { openDatabase } from '../db/connection'
import { runMigrations } from '../db/migrations'
import { SchedulingStore } from '../scheduling/scheduling-store'
import { resetReplayRecordsForTests } from '../scheduling/timezone'
import type {
  SchedulingToolRuntimeDeps,
  VisibleNotification
} from '../scheduling/scheduling-tools'
import type {
  ChatTurn,
  LlmClient,
  LlmReply,
  Planner,
  Tool,
  ToolSpec,
  TurnStage
} from './types'
import type { VisionClient } from './vision'

function makeTool(name: string): Tool {
  return {
    spec: {
      name,
      description: `${name} tool`,
      parameters: { type: 'object', properties: {}, required: [] },
      risk: 'read',
      requiresConfirmation: false
    },
    run: () => ({ status: 'ok', action: name, message: '' })
  }
}

/** A read-only tool that reports a spoken message, so a turn is recorded. */
function makeSpokenTool(name: string, message: string): Tool {
  return {
    spec: {
      name,
      description: `${name} tool`,
      parameters: { type: 'object', properties: {}, required: [] },
      risk: 'read',
      requiresConfirmation: false
    },
    run: () => ({ status: 'ok', action: name, message })
  }
}

/** Only the four public methods the service calls on a `HistoryStore`. */
class FakeHistory {
  private readonly saved: HistoryRecord[] = []
  private nextId = 1

  record(entry: NewHistoryRecord, now: Date = new Date()): HistoryRecord {
    const record: HistoryRecord = {
      id: `record-${this.nextId}`,
      createdAt: now.toISOString(),
      prompt: entry.prompt,
      reply: entry.reply,
      tool: entry.tool ?? null
    }
    this.nextId += 1
    this.saved.push(record)
    return record
  }

  list(): HistoryRecord[] {
    return [...this.saved]
  }

  delete(id: string): boolean {
    const index = this.saved.findIndex((record) => record.id === id)
    if (index === -1) return false
    this.saved.splice(index, 1)
    return true
  }

  count(): number {
    return this.saved.length
  }

  entries(): HistoryRecord[] {
    return [...this.saved]
  }
}

class FakeVision implements VisionClient {
  constructor(private readonly answerText = 'The file could not be found.') {}

  async answer(): Promise<string> {
    return this.answerText
  }
}

// A minimal, well-formed PNG header: detectImageType only reads the magic bytes.
const PNG_BASE64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a
]).toString('base64')

const CAL_CREATE = makeTool('googlecalendar_create_event')
const CAL_LIST = makeTool('googlecalendar_list_events')

/** A planner that always calls one tool with no arguments. */
function plannerFor(name: string): Planner {
  return {
    plan: async () => ({ kind: 'tool', call: { name, arguments: {} } })
  }
}

/** Records the specs the planner sent to the model, and chooses nothing. */
class RecordingLlmClient implements LlmClient {
  seen: ToolSpec[] | null = null

  async choose(_transcript: string, specs: ToolSpec[]): Promise<LlmReply> {
    this.seen = specs
    return { calls: [], content: null }
  }
}

/** Returns a fixed reply while recording the selection and how often it ran. */
class ScriptedLlmClient implements LlmClient {
  calls = 0
  selectedText: string | null | undefined = undefined

  constructor(private readonly reply: LlmReply) {}

  async choose(
    _transcript: string,
    _specs: ToolSpec[],
    _history?: ChatTurn[],
    selectedText?: string | null
  ): Promise<LlmReply> {
    this.calls += 1
    this.selectedText = selectedText
    return this.reply
  }
}

/** A confirmation-required write tool whose `prepare` optionally returns a card. */
function makeWriteTool(
  name: string,
  prepare: Tool['prepare']
): Tool {
  return {
    spec: {
      name,
      description: `${name} tool`,
      parameters: { type: 'object', properties: {}, required: [] },
      risk: 'write',
      requiresConfirmation: true,
      actionLabel: name
    },
    run: () => ({ status: 'ok', action: name, message: 'Done.' }),
    prepare
  }
}

function statusFor(tools: readonly Tool[]): ComposioStatus {
  return {
    hasKey: true,
    keySource: 'stored',
    sessionId: 'session-1',
    providers: [
      {
        id: 'googlecalendar',
        label: 'Google Calendar',
        connected: tools.length > 0,
        toolCount: tools.length,
        error: null
      }
    ],
    error: null
  }
}

interface FakeState {
  tools: Tool[]
  setKeyTools: Tool[] | null
  refreshError: unknown
  refreshCalls: number
  keys: string[]
}

/** A scripted integration whose network seams are all replaced by state. */
function makeFakeIntegration(initialTools: Tool[] = []) {
  const state: FakeState = {
    tools: [...initialTools],
    setKeyTools: null,
    refreshError: undefined,
    refreshCalls: 0,
    keys: []
  }

  const fake = {
    connectionFailure: () => null,
    get tools(): Tool[] {
      return [...state.tools]
    },
    status(): ComposioStatus {
      return statusFor(state.tools)
    },
    async refresh(): Promise<ComposioStatus> {
      state.refreshCalls += 1
      if (state.refreshError !== undefined) {
        throw state.refreshError
      }
      return statusFor(state.tools)
    },
    async setKey(key: string): Promise<ComposioStatus> {
      state.keys.push(key)
      if (state.setKeyTools !== null) {
        state.tools = [...state.setKeyTools]
      }
      return statusFor(state.tools)
    },
    async clearKey(): Promise<ComposioStatus> {
      state.tools = []
      return statusFor(state.tools)
    },
    async connect() {
      return { ok: true, url: 'https://example.test/connect', message: 'go' }
    },
    async waitForConnection(): Promise<boolean> {
      return true
    },
    async close(): Promise<void> {}
  }

  return {
    integration: fake as unknown as ComposioIntegration,
    state
  }
}

function toolNames(registry: ToolRegistry): string[] {
  return registry.specs().map((spec) => spec.name)
}

beforeEach(() => {
  // Tests 1-6 assume no Groq key, so the rule-only planner is used.
  vi.stubEnv('KESTREL_GROQ_API_KEY', '')
  vi.stubEnv('GROQ_API_KEY', '')
})

afterEach(() => {
  vi.unstubAllEnvs()
  clearProviderLatches()
})

describe('AssistantService integrations', () => {
  it('reports the empty status with no integration', async () => {
    const service = new AssistantService({ registry: new ToolRegistry() })

    expect(service.integrationsStatus()).toEqual(emptyIntegrationsStatus())
    await expect(service.refreshIntegrations()).resolves.toEqual(
      emptyIntegrationsStatus()
    )
  })

  it('registers the integration tools on refresh', async () => {
    const registry = new ToolRegistry()
    const { integration } = makeFakeIntegration([CAL_CREATE, CAL_LIST])
    const service = new AssistantService({ registry, integrations: integration })

    const status = await service.refreshIntegrations()

    expect(toolNames(registry)).toContain('googlecalendar_create_event')
    expect(toolNames(registry)).toContain('googlecalendar_list_events')
    expect(status.providers[0]?.toolCount).toBe(2)
  })

  it('removes a tool the integration no longer reports', async () => {
    const registry = new ToolRegistry()
    const { integration, state } = makeFakeIntegration([CAL_CREATE, CAL_LIST])
    const service = new AssistantService({ registry, integrations: integration })

    await service.refreshIntegrations()
    state.tools = [CAL_CREATE]
    await service.refreshIntegrations()

    expect(toolNames(registry)).toContain('googlecalendar_create_event')
    expect(toolNames(registry)).not.toContain('googlecalendar_list_events')
  })

  it('forwards a new key and re-registers whatever it reports', async () => {
    const registry = new ToolRegistry()
    const { integration, state } = makeFakeIntegration()
    state.setKeyTools = [CAL_LIST]
    const service = new AssistantService({ registry, integrations: integration })

    const status = await service.setIntegrationsKey('secret-key')

    expect(state.keys).toEqual(['secret-key'])
    expect(toolNames(registry)).toContain('googlecalendar_list_events')
    expect(status.providers[0]?.toolCount).toBe(1)
  })

  it('dedupes two concurrent refreshes into one integration call', async () => {
    const registry = new ToolRegistry()
    const { integration, state } = makeFakeIntegration([CAL_CREATE])
    const service = new AssistantService({ registry, integrations: integration })

    await Promise.all([
      service.refreshIntegrations(),
      service.refreshIntegrations()
    ])

    expect(state.refreshCalls).toBe(1)
  })

  it('resolves rather than rejecting when the integration refresh throws', async () => {
    const registry = new ToolRegistry()
    const { integration, state } = makeFakeIntegration([CAL_CREATE])
    state.refreshError = new Error('composio is down')
    const service = new AssistantService({ registry, integrations: integration })

    await expect(service.refreshIntegrations()).resolves.toEqual(
      service.integrationsStatus()
    )
  })

  it('passes every integration tool through to the model', async () => {
    const registry = new ToolRegistry()
    const { integration } = makeFakeIntegration([CAL_CREATE, CAL_LIST])
    const client = new RecordingLlmClient()
    const service = new AssistantService({
      registry,
      integrations: integration,
      client
    })

    await service.refreshIntegrations()
    await service.act('hello there')

    const names = client.seen?.map((spec) => spec.name) ?? []
    expect(names).toEqual(
      expect.arrayContaining([
        'googlecalendar_create_event',
        'googlecalendar_list_events'
      ])
    )
  })
})

describe('AssistantService intent recovery', () => {
  it('keeps a confirmed permission denial distinct from uncertain delivery', async () => {
    const registry = new ToolRegistry()
    const send = makeWriteTool('send_message', () => ({ arguments: {} }))
    const message = "You don't have permission to perform this action."
    send.run = () => ({ status: 'error', action: 'send_message', message })
    registry.register(send)
    const choose = vi.fn(async () => ({ calls: [], content: 'Check whether it was sent.' }))
    const service = new AssistantService({ registry, planner: plannerFor('send_message'), client: { choose } })

    const pending = await service.act('Send Sam a message')
    const result = await service.confirm(pending.planId!, true)

    expect(result).toMatchObject({ status: 'error', message, spokenResponse: message })
    expect(choose).not.toHaveBeenCalled()
  })

  it('blocks the same failed read after argument preparation but allows a corrected target', async () => {
    const registry = new ToolRegistry()
    const lookup = makeTool('lookup')
    lookup.spec.parameters = { type: 'object', properties: { target: { type: 'string' } } }
    lookup.prepare = ({ target }) => ({ arguments: { target: String(target).trim() } })
    const run = vi.fn<Tool['run']>(({ target }) => ({
      status: target === 'Sam' ? 'error' : 'ok', action: 'lookup', message: String(target)
    }))
    lookup.run = run
    registry.register(lookup)
    const choose = vi.fn<LlmClient['choose']>()
      .mockResolvedValueOnce({ calls: [{ name: 'lookup', arguments: { target: ' Sam ' } }], content: null })
      .mockResolvedValueOnce({ calls: [], content: 'Which Sam?' })
      .mockResolvedValueOnce({ calls: [{ name: 'lookup', arguments: { target: 'Sam Lee' } }], content: null })
    const service = new AssistantService({
      registry,
      planner: { plan: async () => ({ kind: 'tool', call: { name: 'lookup', arguments: { target: 'Sam' } } }) },
      client: { choose }
    })

    expect((await service.act('find Sam')).message).toBe('Which Sam?')
    expect(run).toHaveBeenCalledTimes(1)
    expect((await service.act('find Sam Lee')).message).toBe('Sam Lee')
    expect(run).toHaveBeenCalledTimes(3)
  })

  it('asks for clarification after an uncertain write without sending it twice', async () => {
    const registry = new ToolRegistry()
    const send = makeWriteTool('send_message', () => ({ arguments: { to: 'Sam' } }))
    const run = vi.fn(() => { throw new Error('connection closed') })
    send.run = run
    registry.register(send)
    const choose = vi.fn<LlmClient['choose']>()
      .mockResolvedValueOnce({
        calls: [{ name: 'send_message', arguments: { to: 'Samuel' } }],
        content: null
      })
      .mockResolvedValueOnce({ calls: [], content: 'Can you check whether Sam received it?' })
    const service = new AssistantService({
      registry, planner: plannerFor('send_message'), client: { choose }
    })

    const pending = await service.act('send this to Sam')
    const [result, duplicate] = await Promise.all([
      service.confirm(pending.planId!, true),
      service.confirm(pending.planId!, true)
    ])

    expect(duplicate).toEqual(result)
    expect(result.status).toBe('error')
    expect(result.message).toBe('Can you check whether Sam received it?')
    expect(choose.mock.calls[0]?.[0]).toContain('unknown')
    expect(choose.mock.calls[1]?.[0]).toContain('replay is blocked')
    await service.confirm(pending.planId!, true)
    expect(run).toHaveBeenCalledTimes(1)
  })
})

describe('AssistantService confirmation outcomes', () => {
  it('returns the action status when a confirmed write fails', async () => {
    const registry = new ToolRegistry()
    const tool = makeWriteTool('drive_create_file', () => ({ arguments: {} }))
    tool.run = () => ({
      status: 'error',
      action: 'create a Google Drive file',
      message: 'I couldn\'t find a folder called "My Drive".'
    })
    registry.register(tool)
    const service = new AssistantService({
      registry,
      planner: plannerFor('drive_create_file')
    })

    const pending = await service.act('create a doc')
    expect(pending.status).toBe('pending')
    expect(pending.planId).toBeTruthy()

    const outcome = await service.confirm(pending.planId ?? '', true)

    expect(outcome.status).toBe('error')
    expect(outcome.message).toContain('My Drive')
    expect(outcome.spokenResponse).toContain('My Drive')
  })

  it('returns ok when a confirmed write succeeds', async () => {
    const registry = new ToolRegistry()
    registry.register(makeWriteTool('drive_create_file', () => ({ arguments: {} })))
    const service = new AssistantService({
      registry,
      planner: plannerFor('drive_create_file')
    })

    const pending = await service.act('create a doc')
    const outcome = await service.confirm(pending.planId ?? '', true)

    expect(outcome.status).toBe('ok')
    expect(outcome.message).toBe('Done.')
  })
})

describe('AssistantService confirmation cards', () => {
  it('carries a card from prepare into the pending response', async () => {
    const registry = new ToolRegistry()
    const card = { kind: 'email_compose', mode: 'send' }
    registry.register(makeWriteTool('gmail_send_email', () => ({ arguments: {}, card })))
    const service = new AssistantService({
      registry,
      planner: plannerFor('gmail_send_email')
    })

    const response = await service.act('send it')

    expect(response.status).toBe('pending')
    expect(response.card).toEqual(card)
  })

  it('leaves the pending card null when prepare returns none', async () => {
    const registry = new ToolRegistry()
    registry.register(
      makeWriteTool('gmail_create_draft', () => ({ arguments: {} }))
    )
    const service = new AssistantService({
      registry,
      planner: plannerFor('gmail_create_draft')
    })

    const response = await service.act('draft it')

    expect(response.status).toBe('pending')
    expect(response.card).toBeNull()
  })
})

describe('AssistantService confirmation edits', () => {
  /** A write tool whose outcome echoes the body it was run with. */
  function editableWriteTool(): Tool {
    const tool = makeWriteTool('gmail_send_email', () => ({
      arguments: { body: 'original' }
    }))
    tool.run = (args) => ({
      status: 'ok',
      action: 'gmail_send_email',
      message: String(args['body'])
    })
    tool.applyEdits = (args, edits) => ({ ...args, body: edits['body'] })
    return tool
  }

  it('runs with the edited arguments when edits are supplied', async () => {
    const registry = new ToolRegistry()
    registry.register(editableWriteTool())
    const service = new AssistantService({
      registry,
      planner: plannerFor('gmail_send_email')
    })

    const pending = await service.act('send it')
    const outcome = await service.confirm(pending.planId ?? '', true, {
      body: 'edited'
    })

    expect(outcome.status).toBe('ok')
    expect(outcome.message).toBe('edited')
  })

  it('keeps the prepared arguments when no edits are supplied', async () => {
    const registry = new ToolRegistry()
    registry.register(editableWriteTool())
    const service = new AssistantService({
      registry,
      planner: plannerFor('gmail_send_email')
    })

    const pending = await service.act('send it')
    const outcome = await service.confirm(pending.planId ?? '', true)

    expect(outcome.status).toBe('ok')
    expect(outcome.message).toBe('original')
  })
})

describe('AssistantService history', () => {
  const answerPlanner: Planner = {
    plan: async () => ({ kind: 'answer', message: 'It is noon.' })
  }

  function serviceWith(
    planner: Planner,
    history: FakeHistory,
    onHistoryRecorded?: (record: HistoryRecord) => void
  ): AssistantService {
    return new AssistantService({
      registry: new ToolRegistry(),
      planner,
      history: history as unknown as SqliteHistoryStore,
      onHistoryRecorded
    })
  }

  it('records a finished turn with the transcript and spoken reply', async () => {
    const history = new FakeHistory()
    const service = serviceWith(answerPlanner, history)

    await service.act('what time is it')

    expect(history.entries()).toHaveLength(1)
    expect(history.entries()[0]?.prompt).toBe('what time is it')
    expect(history.entries()[0]?.reply).toBe('It is noon.')
  })

  it.each([
    '⟦VOICE⟧ Short answer.\nLIVE_RESPONSE: Written details.',
    'SPOKEN RESPONSE: Short answer.\nWritten details.',
    'Written details.\n⟦VOICE⟧ Short answer.'
  ])('separates spoken and written answers for %s', async (raw) => {
    const history = new FakeHistory()
    const service = serviceWith({ plan: async () => ({ kind: 'answer', message: raw }) }, history)
    const response = await service.act('explain this')
    expect(response).toMatchObject({ message: 'Written details.', spokenResponse: 'Short answer.' })
    expect(history.entries()[0]?.reply).toBe('Written details.')
  })

  it('uses the literal path for speech when asked to read it word for word', async () => {
    const service = serviceWith({
      plan: async () => ({
        kind: 'answer',
        message: '⟦VOICE⟧ src slash main slash index dot ts\nLIVE_RESPONSE: src/main/index.ts'
      })
    }, new FakeHistory())
    const response = await service.act('Read this path word for word: src/main/index.ts')
    expect(response).toMatchObject({
      message: 'src/main/index.ts',
      spokenResponse: 'src/main/index.ts'
    })
  })

  it('records a plain answer with a null tool', async () => {
    const history = new FakeHistory()
    const service = serviceWith(answerPlanner, history)

    await service.act('what time is it')

    expect(history.entries()[0]?.tool).toBeNull()
  })

  it('records an unhandled turn with a null tool', async () => {
    const history = new FakeHistory()
    const service = serviceWith(
      { plan: async () => ({ kind: 'none', message: 'No idea.' }) },
      history
    )

    await service.act('do a backflip')

    expect(history.entries()[0]).toMatchObject({
      prompt: 'do a backflip',
      reply: 'No idea.',
      tool: null
    })
  })

  it('records the action label for a tool turn', async () => {
    const history = new FakeHistory()
    const registry = new ToolRegistry()
    registry.register(makeSpokenTool('current_time', "It's 12:00."))
    const service = new AssistantService({
      registry,
      planner: plannerFor('current_time'),
      history: history as unknown as SqliteHistoryStore
    })

    await service.act('what time is it')

    expect(history.entries()[0]).toMatchObject({
      prompt: 'what time is it',
      reply: "It's 12:00.",
      tool: 'current_time'
    })
  })

  it('records a screen question and answer with the screen tool', async () => {
    const history = new FakeHistory()
    const service = new AssistantService({
      registry: new ToolRegistry(),
      history: history as unknown as SqliteHistoryStore,
      visionClient: new FakeVision()
    })

    await service.askScreen({
      question: 'what error is this?',
      imageBase64: PNG_BASE64,
      marked: false
    })

    expect(history.entries()).toEqual([
      expect.objectContaining({
        prompt: 'what error is this?',
        reply: 'The file could not be found.',
        tool: 'look_at_screen'
      })
    ])
  })

  it('notifies the host with the saved record', async () => {
    const history = new FakeHistory()
    const recorded: HistoryRecord[] = []
    const service = serviceWith(answerPlanner, history, (record) =>
      recorded.push(record)
    )

    await service.act('what time is it')

    expect(recorded).toEqual(history.entries())
    expect(recorded[0]).toBe(history.entries()[0])
  })

  it('does not replay prior Approval needed. turns from history into planner context', async () => {
    const history = new FakeHistory()
    history.record(
      {
        prompt: 'open Slack',
        reply: 'Opened Slack.',
        tool: 'open_app'
      },
      new Date('2026-12-23T11:57:00.000Z')
    )
    history.record(
      {
        prompt: 'Vaibhav',
        reply: 'Send "faizjamadar18@gmail.com" to Vaibhav? Approval needed.',
        tool: 'slack_send_message'
      },
      new Date('2026-12-23T11:58:00.000Z')
    )
    const seenHistory: ChatTurn[][] = []
    const routerPrompts: string[] = []
    const client: LlmClient = {
      async complete(prompt) {
        routerPrompts.push(prompt)
        return '{"categories":["chat"]}'
      },
      async choose(_transcript, _specs, turns = []) {
        seenHistory.push(turns)
        return { calls: [], content: 'How can I help?' }
      }
    }
    const registry = new ToolRegistry()
    registry.register(new OpenAppTool())
    const service = new AssistantService({
      registry,
      client,
      history: history as unknown as SqliteHistoryStore,
      clock: () => new Date('2026-12-23T12:00:00.000Z')
    })

    await service.act('hello')

    expect(routerPrompts[0]).toContain('previous action: Opened Slack.')
    expect(routerPrompts[0]).not.toMatch(/approval\s+needed/i)
    expect(seenHistory[0]).toEqual([
      { role: 'user', content: '[3 minutes ago] open Slack' },
      { role: 'assistant', content: 'Opened Slack.' }
    ])
  })

  it('does not record a turn without a reply', async () => {
    const history = new FakeHistory()
    const service = serviceWith(
      { plan: async () => ({ kind: 'screen', question: 'what is this?' }) },
      history
    )

    const response = await service.act('what is this?')

    expect(response.action).toBe('look_at_screen')
    expect(history.entries()).toEqual([])
  })

  it('does not record when the vision call throws', async () => {
    const history = new FakeHistory()
    const service = new AssistantService({
      registry: new ToolRegistry(),
      history: history as unknown as SqliteHistoryStore,
      visionClient: {
        answer: async () => {
          throw new Error('vision exploded')
        }
      }
    })

    await expect(
      service.askScreen({
        question: 'what is this?',
        imageBase64: PNG_BASE64,
        marked: false
      })
    ).rejects.toThrow()
    expect(history.entries()).toEqual([])
  })
})

describe('AssistantService tool chaining and synthesis', () => {
  it('synthesizes a concise spoken answer when a read tool returns content for a summary inquiry', async () => {
    const registry = new ToolRegistry()
    registry.register({
      spec: {
        name: 'notion_read_page',
        description: 'read a Notion page',
        parameters: { type: 'object', properties: {}, required: [] },
        risk: 'read',
        requiresConfirmation: false,
        actionLabel: 'read a Notion page'
      },
      run: () => ({
        status: 'ok',
        action: 'read a Notion page',
        message:
          'DP\n\n- Project Alpha is launching on Monday\n- Beta testing starts Friday'
      })
    })

    const fakeClient = {
      choose: vi.fn().mockResolvedValue({
        calls: [],
        content:
          'Your DP notes state that Project Alpha launches on Monday and Beta testing starts on Friday.'
      })
    }

    const service = new AssistantService({
      registry,
      planner: plannerFor('notion_read_page'),
      client: fakeClient
    })

    const response = await service.act('summarize my DP notes')

    expect(fakeClient.choose).toHaveBeenCalledTimes(1)
    expect(fakeClient.choose).toHaveBeenCalledWith(
      expect.stringContaining(
        "The tool 'notion_read_page' returned: DP\n\n- Project Alpha is launching on Monday\n- Beta testing starts Friday."
      ),
      []
    )
    expect(fakeClient.choose).toHaveBeenCalledWith(
      expect.stringContaining('⟦VOICE⟧'),
      []
    )
    expect(response.status).toBe('ok')
    expect(response.action).toBe('read a Notion page')
    expect(response.message).toBe(
      'Your DP notes state that Project Alpha launches on Monday and Beta testing starts on Friday.'
    )
    expect(response.spokenResponse).toBe(
      'Your DP notes state that Project Alpha launches on Monday and Beta testing starts on Friday.'
    )
  })

  it('keeps links visible without reading them aloud when synthesis fails', async () => {
    const registry = new ToolRegistry()
    const url = 'https://example.com/launch/release-checklist'
    registry.register({
      spec: {
        name: 'notion_read_page',
        description: 'read',
        parameters: { type: 'object', properties: {}, required: [] },
        risk: 'read',
        requiresConfirmation: false
      },
      run: () => ({
        status: 'ok',
        action: 'notion_read_page',
        message: `Release notes: Launch on Friday. Checklist: ${url}`
      })
    })
    const service = new AssistantService({
      registry,
      planner: plannerFor('notion_read_page'),
      client: { choose: vi.fn().mockRejectedValue(new Error('fetch failed')) }
    })
    const response = await service.act('When is the launch?')
    expect(response.message).toContain(url)
    expect(response.spokenResponse).toContain('Friday')
    expect(response.spokenResponse).not.toContain(url)
  })

  it('falls back to the raw tool output if synthesis fails', async () => {
    const registry = new ToolRegistry()
    registry.register({
      spec: {
        name: 'notion_read_page',
        description: 'read a Notion page',
        parameters: { type: 'object', properties: {}, required: [] },
        risk: 'read',
        requiresConfirmation: false,
        actionLabel: 'read a Notion page'
      },
      run: () => ({
        status: 'ok',
        action: 'read a Notion page',
        message: 'Raw note content'
      })
    })

    const fakeClient = {
      choose: vi.fn().mockRejectedValue(new Error('LLM synthesis timeout'))
    }

    const service = new AssistantService({
      registry,
      planner: plannerFor('notion_read_page'),
      client: fakeClient
    })

    const response = await service.act('summarize my DP notes')

    expect(response.status).toBe('ok')
    expect(response.action).toBe('read a Notion page')
    expect(response.message).toBe('Raw note content')
    expect(response.spokenResponse).toBe('Raw note content')
  })
})

describe('AssistantService email reply composition', () => {
  it('gives a tool prepare the LLM-written reply body', async () => {
    const registry = new ToolRegistry()
    const tool = makeWriteTool('gmail_reply_email', async (args, ctx) => {
      const written = await ctx.composeEmailReply!({
        sender: 'Sam',
        subject: 'Meeting',
        body: 'Can you make it?',
        instruction: 'reply and say yes',
        draft: ''
      })
      const body = written ?? ''
      return {
        arguments: { ...args },
        outcome: {
          status: 'ok',
          action: 'draft a reply',
          message: '',
          spokenResponse: null,
          card: { kind: 'email_reply', title: 'Reply drafted', body }
        }
      }
    })
    registry.register(tool)

    const fakeClient = {
      choose: vi.fn().mockResolvedValue({
        calls: [],
        content: 'Yes, I will be there.'
      })
    }
    const service = new AssistantService({
      registry,
      planner: plannerFor('gmail_reply_email'),
      client: fakeClient
    })

    const response = await service.act('reply saying yes')

    expect(fakeClient.choose).toHaveBeenCalledTimes(1)
    const [prompt, specs] = fakeClient.choose.mock.calls[0]
    expect(specs).toEqual([])
    expect(prompt).toContain('Can you make it?')
    expect(prompt).toContain('reply and say yes')
    expect(response.status).toBe('ok')
    expect(response.planId).toBeNull()
    expect(response.card).toMatchObject({
      kind: 'email_reply',
      title: 'Reply drafted',
      body: 'Yes, I will be there.'
    })
  })
})

describe('AssistantService selected-text rewriting', () => {
  function editService(reply: LlmReply): {
    service: AssistantService
    client: ScriptedLlmClient
  } {
    const registry = new ToolRegistry()
    registry.register(new EditTextTool())
    const client = new ScriptedLlmClient(reply)
    return {
      service: new AssistantService({
        registry,
        planner: new GroqPlanner(registry, client)
      }),
      client
    }
  }

  it('returns the rewritten selection as text the desktop can paste', async () => {
    const { service, client } = editService({
      calls: [
        { name: 'edit_text', arguments: { new_text: '  Hi Sam, quick note.  ' } }
      ],
      content: null
    })

    const response = await service.act(
      'rewrite this to sound more formal',
      'hey sam, quick note'
    )

    expect(client.selectedText).toBe('hey sam, quick note')
    expect(response.status).toBe('ok')
    expect(response.action).toBe('edit_text')
    expect(response.text).toBe('Hi Sam, quick note.')
    expect(response.message).toBe('Updated your selection.')
    expect(response.spokenResponse).toBe('Updated your selection.')
    expect(response.card).toBeNull()
    expect(response.results).toBeNull()
  })

  it('refuses edit_text when no selection was captured', async () => {
    const { service, client } = editService({
      calls: [{ name: 'edit_text', arguments: { new_text: 'Rewritten.' } }],
      content: null
    })

    const response = await service.act('rewrite this')

    expect(client.selectedText).toBeNull()
    expect(response.status).not.toBe('ok')
    expect(response.action).toBe('edit_text')
    expect(response.text).toBeNull()
    expect(response.message).toBe(
      'There is no selected text to rewrite. Answer the user normally instead.'
    )
    expect(response.spokenResponse).toBe(response.message)
  })

  it('keeps the rewritten text instead of re-synthesizing it', async () => {
    const { service, client } = editService({
      calls: [{ name: 'edit_text', arguments: { new_text: 'Short.' } }],
      content: null
    })

    const response = await service.act(
      'what does this say? rewrite it shorter',
      'A long passage of text.'
    )

    expect(client.calls).toBe(1)
    expect(response.status).toBe('ok')
    expect(response.text).toBe('Short.')
    expect(response.message).toBe('Updated your selection.')
  })

  it('asks for the AI model when only the rule planner is configured', async () => {
    const service = new AssistantService({
      registry: new ToolRegistry(),
      planner: new RulePlanner()
    })

    const response = await service.act('make this more formal', 'hey sam')

    expect(response.status).toBe('unhandled')
    expect(response.action).toBe('none')
    expect(response.text).toBeNull()
    expect(response.message).toBe(
      'I need the AI model configured to rewrite your selection.'
    )
    expect(response.spokenResponse).toBe(response.message)
  })
})

describe('AssistantService dynamic BYOK language model config', () => {
  it('blocks agent mode and screen Q&A when disconnected even if .env GROQ_API_KEY is set', async () => {
    vi.stubEnv('GROQ_API_KEY', 'gsk_env_should_be_ignored')
    vi.stubEnv('KESTREL_GROQ_API_KEY', 'gsk_kestrel_env_should_be_ignored')

    const fetchSpy = vi.fn()
    const service = new AssistantService({
      registry: new ToolRegistry(),
      getLanguageModelConfig: () => null,
      groqFetch: fetchSpy as unknown as typeof fetch
    })

    const actResult = await service.act('open notepad')

    expect(actResult.status).toBe('error')
    expect(actResult.action).toBe('none')
    expect(actResult.message).toBe(LANGUAGE_MODEL_NOT_CONNECTED_MESSAGE)
    expect(actResult.spokenResponse).toBe(LANGUAGE_MODEL_NOT_CONNECTED_MESSAGE)
    expect(service.plannerStatus()).toEqual({
      provider: 'groq',
      configured: false,
      model: 'qwen/qwen3.8-27b'
    })
    await expect(
      service.askScreen({
        question: 'what is on screen?',
        imageBase64: PNG_BASE64,
        marked: false
      })
    ).rejects.toMatchObject({
      status: 503,
      detail: LANGUAGE_MODEL_NOT_CONNECTED_MESSAGE
    })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('picks up newly connected Groq key and model updates without restart, and uses only the active model for vision', async () => {
    vi.stubEnv('GROQ_API_KEY', 'gsk_env_should_be_ignored')
    let activeConfig: ActiveLanguageModelConfig | null = null
    const seenRequests: Array<{ auth: string; model: string }> = []

    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>
      const body = JSON.parse(String(init.body)) as { model: string }
      if (String(init.body).includes('Choose which available category')) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"categories":["chat"]}' } }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      seenRequests.push({ auth: headers.Authorization, model: body.model })
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Dynamic answer.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })

    const service = new AssistantService({
      registry: new ToolRegistry(),
      getLanguageModelConfig: () => activeConfig,
      groqFetch: fetchImpl as unknown as typeof fetch
    })

    // Initially disconnected.
    const blocked = await service.act('hello')
    expect(blocked.status).toBe('error')

    // Connect with gpt-oss-120b without recreating AssistantService.
    activeConfig = {
      provider: 'groq',
      apiKey: 'gsk_dynamic_1',
      model: 'openai/gpt-oss-120b',
      visionModel: 'qwen/qwen3.8-27b'
    }

    const first = await service.act('hello')
    expect(first.status).toBe('ok')
    expect(first.message).toBe('Dynamic answer.')
    expect(service.plannerStatus()).toEqual({
      provider: 'groq',
      configured: true,
      model: 'openai/gpt-oss-120b'
    })

    // Screen Q&A uses ONLY the active model (must NOT silently fall back to qwen/qwen3.8-27b).
    await expect(
      service.askScreen({
        question: 'what error?',
        imageBase64: PNG_BASE64,
        marked: false
      })
    ).rejects.toMatchObject({ status: 400 })
    expect(seenRequests).toEqual([
      { auth: 'Bearer gsk_dynamic_1', model: 'openai/gpt-oss-120b' }
    ])

    // Switching to qwen/qwen3.8-27b (Groq default) enables Screen Q&A without throwing ProviderVisionUnsupportedError.
    activeConfig = {
      provider: 'groq',
      apiKey: 'gsk_dynamic_1',
      model: 'qwen/qwen3.8-27b',
      visionModel: 'qwen/qwen3.8-27b'
    }
    const qwenScreen = await service.askScreen({
      question: 'what error?',
      imageBase64: PNG_BASE64,
      marked: false
    })
    expect(qwenScreen.answer).toBe('Dynamic answer.')
    expect(qwenScreen.model).toBe('qwen/qwen3.8-27b')
    expect(seenRequests[1]).toEqual({
      auth: 'Bearer gsk_dynamic_1',
      model: 'qwen/qwen3.8-27b'
    })

    // Switching to another vision-capable Groq model enables Screen Q&A with that model.
    activeConfig = {
      provider: 'groq',
      apiKey: 'gsk_dynamic_1',
      model: 'meta-llama/llama-4-scout-17b-16e-instruct',
      visionModel: 'meta-llama/llama-4-scout-17b-16e-instruct'
    }
    const screen = await service.askScreen({
      question: 'what error?',
      imageBase64: PNG_BASE64,
      marked: false
    })
    expect(screen.answer).toBe('Dynamic answer.')
    expect(screen.model).toBe('meta-llama/llama-4-scout-17b-16e-instruct')
    expect(seenRequests[2]).toEqual({
      auth: 'Bearer gsk_dynamic_1',
      model: 'meta-llama/llama-4-scout-17b-16e-instruct'
    })

    // Disconnect at runtime and confirm immediate re-gating.
    activeConfig = null
    const afterDisconnect = await service.act('open notepad')
    expect(afterDisconnect.status).toBe('error')
    expect(afterDisconnect.message).toBe(LANGUAGE_MODEL_NOT_CONNECTED_MESSAGE)

    // Reconnect with openai/gpt-oss-20b without restart; text works, askScreen rejects 400 before fetch.
    activeConfig = {
      provider: 'groq',
      apiKey: 'gsk_dynamic_2',
      model: 'openai/gpt-oss-20b',
      visionModel: 'openai/gpt-oss-20b'
    }
    const afterReconnect = await service.act('hello again')
    expect(afterReconnect.status).toBe('ok')
    expect(seenRequests[3]).toEqual({
      auth: 'Bearer gsk_dynamic_2',
      model: 'openai/gpt-oss-20b'
    })
    const callsBeforeGptOss20bVision = seenRequests.length
    await expect(
      service.askScreen({
        question: 'what error?',
        imageBase64: PNG_BASE64,
        marked: false
      })
    ).rejects.toMatchObject({ status: 400 })
    expect(seenRequests).toHaveLength(callsBeforeGptOss20bVision)
  })

  it('invalidates cached planner/client on provider, baseUrl, or customApiFormat changes and supports key-less custom APIs', async () => {
    const registry = new ToolRegistry()
    registry.register({
      spec: {
        name: 'notion_read_page',
        description: 'read a Notion page',
        parameters: { type: 'object', properties: {}, required: [] },
        risk: 'read',
        requiresConfirmation: false,
        actionLabel: 'read a Notion page',
        category: 'notion'
      },
      run: () => ({
        status: 'ok',
        action: 'read a Notion page',
        message: 'Raw DP note'
      })
    })

    let activeConfig: ActiveLanguageModelConfig | null = {
      provider: 'openai',
      apiKey: 'sk-openai',
      model: 'gpt-5.4-nano',
      visionModel: 'gpt-5.4-nano'
    }
    const urls: string[] = []
    const authHeaders: Array<string | undefined> = []
    let toolCallSent = false

    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      urls.push(url)
      const headers = init.headers as Record<string, string>
      authHeaders.push(headers.Authorization)
      const rawBody = String(init.body)
      const isRouter = rawBody.includes('Choose which available category')
      const text = isRouter
        ? rawBody.includes('summarize my DP notes')
          ? '{"categories":["notion"]}'
          : '{"categories":["chat"]}'
        : null
      if (url.includes('/v1/messages')) {
        return new Response(
          JSON.stringify({
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: text ?? 'Anthropic reply.' }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (url.endsWith('/responses')) {
        return new Response(
          JSON.stringify({
            object: 'response',
            status: 'completed',
            output: [
              {
                type: 'message',
                content: [{ type: 'output_text', text: text ?? 'Responses reply.' }]
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (!isRouter && !toolCallSent) {
        toolCallSent = true
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [
                    { id: 'c1', type: 'function', function: { name: 'notion_read_page', arguments: '{}' } }
                  ]
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: text ?? 'Completions reply.' } }]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })

    const service = new AssistantService({
      registry,
      getLanguageModelConfig: () => activeConfig,
      groqFetch: fetchImpl as unknown as typeof fetch
    })

    // 1. OpenAI tool call + synthesis.
    expect(service.plannerStatus()).toEqual({
      provider: 'openai',
      configured: true,
      model: 'gpt-5.4-nano'
    })
    const openAiRes = await service.act('summarize my DP notes')
    expect(openAiRes.message).toBe('Completions reply.')
    expect(urls).toEqual([
      'https://api.openai.com/v1/chat/completions',
      'https://api.openai.com/v1/chat/completions',
      'https://api.openai.com/v1/chat/completions'
    ])

    // 2. Switch to Anthropic immediately without restart.
    activeConfig = {
      provider: 'anthropic',
      apiKey: 'sk-ant',
      model: 'claude-haiku-4-5',
      visionModel: 'claude-haiku-4-5'
    }
    expect(service.plannerStatus()).toEqual({
      provider: 'anthropic',
      configured: true,
      model: 'claude-haiku-4-5'
    })
    const antRes = await service.act('hello')
    expect(antRes.message).toBe('Anthropic reply.')
    expect(urls.slice(3)).toEqual([
      'https://api.anthropic.com/v1/messages',
      'https://api.anthropic.com/v1/messages'
    ])

    // 3. Switch to custom without API key (completions).
    activeConfig = {
      provider: 'custom',
      apiKey: '',
      model: 'llama3.2',
      visionModel: 'llama3.2',
      baseUrl: 'http://localhost:11434/v1',
      customApiFormat: 'completions'
    }
    expect(service.plannerStatus()).toEqual({
      provider: 'custom',
      configured: true,
      model: 'llama3.2'
    })
    const customCompRes = await service.act('hello')
    expect(customCompRes.message).toBe('Completions reply.')
    expect(urls[5]).toBe('http://localhost:11434/v1/chat/completions')
    expect(authHeaders[5]).toBeUndefined()

    // 4. Mutate custom baseUrl and customApiFormat -> cache must invalidate immediately.
    activeConfig = {
      ...activeConfig,
      baseUrl: 'http://127.0.0.1:9000/v1',
      customApiFormat: 'responses'
    }
    const customRespRes = await service.act('hello')
    expect(customRespRes.message).toBe('Responses reply.')
    expect(urls[7]).toBe('http://127.0.0.1:9000/v1/responses')

    // 5. Custom with blank baseUrl is treated as disconnected.
    activeConfig = {
      provider: 'custom',
      apiKey: '',
      model: 'llama3.2',
      visionModel: 'llama3.2',
      baseUrl: '   '
    }
    expect(service.plannerStatus()).toEqual({
      provider: 'custom',
      configured: false,
      model: 'llama3.2'
    })
    const blockedCustom = await service.act('hello')
    expect(blockedCustom.status).toBe('error')
    expect(blockedCustom.message).toBe(LANGUAGE_MODEL_NOT_CONNECTED_MESSAGE)
  })

  it('routes askScreen through active vision model, rejects text-only models with 400, and triggers onLearnedTextOnly', async () => {
    const learned: Array<{ provider: string; model: string }> = []
    let activeConfig: ActiveLanguageModelConfig = {
      provider: 'gemini',
      apiKey: 'AIza-test',
      model: 'gemini-3.8-flash',
      visionModel: 'gemini-3.8-flash',
      learnedTextOnlyModels: {}
    }

    let rejectNextImage = false
    const fetchImpl = vi.fn(async (url: string) => {
      if (rejectNextImage) {
        return new Response(
          JSON.stringify({ error: { message: 'This model does not support image_url input.' } }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (url.includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({
            candidates: [
              { finishReason: 'STOP', content: { parts: [{ text: 'Gemini sees a dialog.' }] } }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Custom vision sees a dialog.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })

    const service = new AssistantService({
      registry: new ToolRegistry(),
      getLanguageModelConfig: () => activeConfig,
      onLearnedTextOnly: (provider, model) => {
        learned.push({ provider, model })
        activeConfig = {
          ...activeConfig,
          learnedTextOnlyModels: {
            ...(activeConfig.learnedTextOnlyModels ?? {}),
            [`${provider}::${model.toLowerCase()}`]: Date.now()
          }
        }
      },
      groqFetch: fetchImpl as unknown as typeof fetch
    })

    // Gemini vision succeeds and returns active model.
    const geminiScreen = await service.askScreen({
      question: 'what is shown?',
      imageBase64: PNG_BASE64,
      marked: true
    })
    expect(geminiScreen).toMatchObject({
      answer: 'Gemini sees a dialog.',
      model: 'gemini-3.8-flash'
    })

    // DeepSeek text-only model is rejected with 400 before fetch.
    activeConfig = {
      provider: 'deepseek',
      apiKey: 'sk-ds',
      model: 'deepseek-v4-pro',
      visionModel: 'deepseek-v4-pro'
    }
    const countBeforeTextOnly = fetchImpl.mock.calls.length
    await expect(
      service.askScreen({
        question: 'what is shown?',
        imageBase64: PNG_BASE64,
        marked: false
      })
    ).rejects.toMatchObject({ status: 400 })
    expect(fetchImpl.mock.calls.length).toBe(countBeforeTextOnly)

    // Custom without acceptsImages=true is rejected with 400 before fetch.
    activeConfig = {
      provider: 'custom',
      apiKey: '',
      model: 'llava',
      visionModel: 'llava',
      baseUrl: 'http://localhost:11434/v1'
    }
    await expect(
      service.askScreen({
        question: 'what is shown?',
        imageBase64: PNG_BASE64,
        marked: false
      })
    ).rejects.toMatchObject({ status: 400 })
    expect(fetchImpl.mock.calls.length).toBe(countBeforeTextOnly)

    // Custom with acceptsImages=true succeeds without API key.
    activeConfig = {
      ...activeConfig,
      acceptsImages: true
    }
    const customScreen = await service.askScreen({
      question: 'what is shown?',
      imageBase64: PNG_BASE64,
      marked: false
    })
    expect(customScreen).toMatchObject({
      answer: 'Custom vision sees a dialog.',
      model: 'llava'
    })

    // Runtime image rejection on OpenAI custom model invokes onLearnedTextOnly and rejects with 400.
    activeConfig = {
      provider: 'openai',
      apiKey: 'sk-openai',
      model: 'gpt-text-only-custom',
      visionModel: 'gpt-text-only-custom',
      learnedTextOnlyModels: {}
    }
    rejectNextImage = true
    await expect(
      service.askScreen({
        question: 'what is shown?',
        imageBase64: PNG_BASE64,
        marked: false
      })
    ).rejects.toMatchObject({ status: 400 })
    expect(learned).toEqual([{ provider: 'openai', model: 'gpt-text-only-custom' }])

    // Subsequent call uses learnedTextOnlyModels and short-circuits before fetch.
    rejectNextImage = false
    const callsAfterLearned = fetchImpl.mock.calls.length
    await expect(
      service.askScreen({
        question: 'what is shown?',
        imageBase64: PNG_BASE64,
        marked: false
      })
    ).rejects.toMatchObject({ status: 400 })
    expect(fetchImpl.mock.calls.length).toBe(callsAfterLearned)
  })
})

describe('AssistantService agent memory injection & turn completion', () => {
  it('forwards getMemoryContext dynamically to both planner and askScreen vision client without invalidating cache', async () => {
    const activeConfig: ActiveLanguageModelConfig = {
      provider: 'openai',
      apiKey: 'sk-test-memory',
      model: 'gpt-5.4-nano',
      visionModel: 'gpt-5.4-nano'
    }
    let memoryContext: AgentMemoryContext | null = {
      firstName: 'Ada',
      lastName: 'Lovelace',
      preferencesMd: '## Preferences\n- Concise replies'
    }
    const seenSystemPrompts: string[] = []

    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as {
        messages: Array<{ role: string; content: string }>
      }
      const system = body.messages.find((m) => m.role === 'system')?.content ?? ''
      if (system.includes('Choose which available category')) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"categories":["chat"]}' } }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      seenSystemPrompts.push(system)
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Answer from model.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })

    const service = new AssistantService({
      registry: new ToolRegistry(),
      getLanguageModelConfig: () => activeConfig,
      getMemoryContext: () => memoryContext,
      groqFetch: fetchImpl as unknown as typeof fetch
    })

    await service.act('hello')
    expect(seenSystemPrompts[0]).toContain('User name: Ada Lovelace')
    expect(seenSystemPrompts[0]).toContain('Agent knowledge:\n## Preferences\n- Concise replies')

    // Update memory in-place without changing model config -> next act & askScreen see new memory
    memoryContext = {
      firstName: 'Grace',
      lastName: 'Hopper',
      preferencesMd: '## Goals\n- Finish compiler'
    }
    await service.act('next question')
    expect(seenSystemPrompts[1]).toContain('User name: Grace Hopper')
    expect(seenSystemPrompts[1]).toContain('Agent knowledge:\n## Goals\n- Finish compiler')

    await service.askScreen({
      question: 'what is on screen?',
      imageBase64: PNG_BASE64,
      marked: false
    })
    expect(seenSystemPrompts[2]).toContain('User name: Grace Hopper')
    expect(seenSystemPrompts[2]).toContain('Agent knowledge:\n## Goals\n- Finish compiler')
  })

  it('forwards filtered non-empty getDictionary entries into planner context and omits when empty', async () => {
    const seenContexts: Array<Parameters<Planner['plan']>[1]> = []
    let dictionary: SpellingEntry[] = [
      { id: '1', text: ' Kanuel ', description: ' kay null ' },
      { id: '2', text: '   ', description: 'ignored' },
      { id: '3', text: 'Kestrel', description: '   ' }
    ]
    const fakePlanner: Planner = {
      async plan(_transcript, context) {
        seenContexts.push(context)
        return { kind: 'answer', message: 'ok' }
      }
    }
    const service = new AssistantService({
      registry: new ToolRegistry(),
      planner: fakePlanner,
      getDictionary: () => dictionary
    })

    await service.act('hello Kanuel')
    expect(seenContexts[0]?.dictionary).toEqual([
      { text: 'Kanuel', description: 'kay null' },
      { text: 'Kestrel' }
    ])

    dictionary = [{ id: '4', text: '   ' }]
    await service.act('hello again')
    expect(seenContexts[1]).not.toHaveProperty('dictionary')
  })

  it('fires onAgentTurnCompleted on completed act, confirm, and askScreen turns, and skips errors, pending confirmations, look_at_screen, and empty transcripts', async () => {
    const completed: Array<{
      sessionId: string
      transcript: string
      responseText: string
      contactEvidence?: AgentContactEvidence[]
    }> = []

    const registry = new ToolRegistry()
    registry.register(makeSpokenTool('current_time', 'It is 11:30 AM.'))
    registry.register(makeWriteTool('drive_create_file', () => ({ arguments: { name: 'notes.txt' } })))
    const failingWrite = makeWriteTool('drive_delete_file', () => ({ arguments: { file: 'x' } }))
    failingWrite.run = () => ({
      status: 'error',
      action: 'delete a Google Drive file',
      message: 'Failed to delete.'
    })
    registry.register(failingWrite)

    let nextDirective: Awaited<ReturnType<Planner['plan']>> = {
      kind: 'answer',
      message: 'Hello there!'
    }
    const service = new AssistantService({
      registry,
      planner: { plan: async () => nextDirective },
      visionClient: new FakeVision('Screen shows an editor.'),
      onAgentTurnCompleted: async (turn) => {
        completed.push(turn)
      }
    })

    // 1. Plain answer ok -> fires
    await service.act('hi')
    expect(completed).toHaveLength(1)
    expect(completed[0]).toMatchObject({
      transcript: 'hi',
      responseText: 'Hello there!'
    })
    expect(completed[0].sessionId).toBeTruthy()

    // 2. Non-confirmation tool ok -> fires
    nextDirective = { kind: 'tool', call: { name: 'current_time', arguments: {} } }
    await service.act('what time is it?')
    expect(completed).toHaveLength(2)
    expect(completed[1]).toMatchObject({
      transcript: 'what time is it?',
      responseText: 'It is 11:30 AM.'
    })

    // 3. Empty/whitespace transcript -> skipped
    nextDirective = { kind: 'answer', message: 'Ignored' }
    await service.act('   ')
    expect(completed).toHaveLength(2)

    // 4. Unhandled ('none') -> skipped
    nextDirective = { kind: 'none', message: 'No clue.' }
    await service.act('gibberish')
    expect(completed).toHaveLength(2)

    // 5. Screen directive ('look_at_screen') in act -> skipped; askScreen -> fires
    nextDirective = { kind: 'screen', question: 'what is this?' }
    await service.act('what is this?')
    expect(completed).toHaveLength(2)

    await service.askScreen({
      question: 'what is this?',
      imageBase64: PNG_BASE64,
      marked: false
    })
    expect(completed).toHaveLength(3)
    expect(completed[2]).toMatchObject({
      transcript: 'what is this?',
      responseText: 'Screen shows an editor.'
    })

    // 6. Pending confirmation -> skipped on act, skipped on cancel, fires on confirm ok
    nextDirective = { kind: 'tool', call: { name: 'drive_create_file', arguments: {} } }
    const pending1 = await service.act('create notes.txt')
    expect(pending1.status).toBe('pending')
    expect(pending1.requiresConfirmation).toBe(true)
    expect(completed).toHaveLength(3)

    await service.confirm(pending1.planId ?? '', false)
    expect(completed).toHaveLength(3)

    const pending2 = await service.act('create notes.txt please')
    expect(completed).toHaveLength(3)
    const confirmOk = await service.confirm(pending2.planId ?? '', true)
    expect(confirmOk.status).toBe('ok')
    expect(completed).toHaveLength(4)
    expect(completed[3]).toMatchObject({
      transcript: 'create notes.txt please',
      responseText: 'Done.'
    })
    expect(new Set(completed.map((c) => c.sessionId)).size).toBe(4)

    // Re-confirming an already completed plan must NOT fire twice
    await service.confirm(pending2.planId ?? '', true)
    expect(completed).toHaveLength(4)

    // 7. Confirmed tool returning status === 'error' -> skipped
    nextDirective = { kind: 'tool', call: { name: 'drive_delete_file', arguments: {} } }
    const pendingErr = await service.act('delete x')
    const confirmErr = await service.confirm(pendingErr.planId ?? '', true)
    expect(confirmErr.status).toBe('error')
    expect(completed).toHaveLength(4)

    // 8. Disconnected / error act -> skipped; failing vision -> skipped
    const failingService = new AssistantService({
      registry: new ToolRegistry(),
      getLanguageModelConfig: () => null,
      visionClient: {
        answer: async () => {
          throw new Error('vision down')
        }
      },
      onAgentTurnCompleted: (turn) => {
        completed.push(turn)
      }
    })
    const blocked = await failingService.act('hello')
    expect(blocked.status).toBe('error')
    await expect(
      failingService.askScreen({
        question: 'broken?',
        imageBase64: PNG_BASE64,
        marked: false
      })
    ).rejects.toThrow()
    expect(completed).toHaveLength(4)
  })

  it('extracts safe AgentContactEvidence without message bodies or secrets from Gmail and Slack tools', async () => {
    const completed: Array<{
      sessionId: string
      transcript: string
      responseText: string
      contactEvidence?: AgentContactEvidence[]
    }> = []

    const registry = new ToolRegistry()
    const gmailTools = createGmailTools({
      callTool: async (slug) => {
        if (slug === 'GMAIL_FETCH_EMAILS') {
          return {
            isError: false,
            text: JSON.stringify({
              data: {
                messages: [
                  {
                    messageId: 'm1',
                    threadId: 't1',
                    sender: 'Charles Babbage <charles@example.com>',
                    subject: 'Engine specs',
                    snippet: 'Super secret email snippet body sk-live-secret-123',
                    to: 'ada@example.com',
                    messageTimestamp: '1700000000000'
                  }
                ]
              }
            })
          }
        }
        if (slug === 'GMAIL_FETCH_MESSAGE_BY_THREAD_ID') {
          return {
            isError: false,
            text: JSON.stringify({
              data: [{ messageId: 'm1', body: 'Top secret original message body' }]
            })
          }
        }
        return { isError: false, text: JSON.stringify({ ok: true }) }
      }
    })
    for (const tool of gmailTools) registry.register(tool)

    const slackTools = createSlackTools({
      callTool: async (slug) => {
        if (slug === 'SLACK_FIND_CHANNELS' || slug === 'SLACK_LIST_ALL_CHANNELS') {
          return {
            isError: false,
            text: JSON.stringify({
              ok: true,
              channels: [{ id: 'C1234567', name: 'engineering' }]
            })
          }
        }
        if (slug === 'SLACK_FIND_USERS') {
          return {
            isError: false,
            text: JSON.stringify({
              ok: true,
              members: [
                {
                  id: 'U1234567',
                  name: 'graceh',
                  real_name: 'Grace Hopper',
                  profile: { display_name: 'Grace Hopper', email: 'grace@example.com' }
                }
              ]
            })
          }
        }
        if (slug === 'SLACK_OPEN_DM') {
          return { isError: false, text: JSON.stringify({ ok: true, channel: { id: 'D1234567' } }) }
        }
        return {
          isError: false,
          text: JSON.stringify({ ok: true, channel: 'C1234567', ts: '1700.1' })
        }
      }
    })
    for (const tool of slackTools) registry.register(tool)

    let directive: Awaited<ReturnType<Planner['plan']>> = {
      kind: 'none',
      message: 'none'
    }
    const service = new AssistantService({
      registry,
      planner: { plan: async () => directive },
      onAgentTurnCompleted: (turn) => {
        completed.push(turn)
      }
    })

    // 1. gmail_send_email (after confirm)
    directive = {
      kind: 'tool',
      call: {
        name: 'gmail_send_email',
        arguments: {
          recipient: 'Charles',
          subject: 'Secret subject',
          body: 'Private message body with password=hunter2',
          cc: 'ada@example.com'
        }
      }
    }
    const pendingEmail = await service.act('send an email to Charles')
    expect(pendingEmail.status).toBe('pending')
    expect(completed).toHaveLength(0)

    const sentEmail = await service.confirm(pendingEmail.planId ?? '', true)
    expect(sentEmail.status).toBe('ok')
    expect(completed).toHaveLength(1)
    expect(completed[0].contactEvidence).toEqual([
      { platform: 'Gmail', name: 'Charles', kind: 'person', detail: 'charles@example.com' },
      { platform: 'Gmail', name: 'ada@example.com', kind: 'person', detail: 'ada@example.com' }
    ])
    const serializedEmailEvidence = JSON.stringify(completed[0].contactEvidence)
    expect(serializedEmailEvidence).not.toContain('hunter2')
    expect(serializedEmailEvidence).not.toContain('Private message body')
    expect(serializedEmailEvidence).not.toContain('Secret subject')

    // 2. gmail_reply_email (completes directly in act as draft card)
    directive = {
      kind: 'tool',
      call: {
        name: 'gmail_reply_email',
        arguments: {
          query: 'Engine specs',
          message: 'My private reply token gsk_secret_999'
        }
      }
    }
    const replied = await service.act('reply to the engine specs email')
    expect(replied.status).toBe('ok')
    expect(completed).toHaveLength(2)
    expect(completed[1].contactEvidence).toEqual([
      {
        platform: 'Gmail',
        name: 'Charles Babbage',
        kind: 'person',
        detail: 'charles@example.com'
      }
    ])
    expect(JSON.stringify(completed[1].contactEvidence)).not.toContain('gsk_secret_999')

    // 3. slack_send_message to channel (after confirm)
    directive = {
      kind: 'tool',
      call: {
        name: 'slack_send_message',
        arguments: {
          recipient: '#engineering',
          message: 'Confidential release notes sk-abc123'
        }
      }
    }
    const pendingSlackChannel = await service.act('slack #engineering')
    expect(pendingSlackChannel.status).toBe('pending')
    await service.confirm(pendingSlackChannel.planId ?? '', true)
    expect(completed).toHaveLength(3)
    expect(completed[2].contactEvidence).toEqual([
      { platform: 'Slack', name: '#engineering', kind: 'channel', detail: 'C1234567' }
    ])
    expect(JSON.stringify(completed[2].contactEvidence)).not.toContain('Confidential release')

    // 4. slack_open_dm to person (completes directly in act)
    directive = {
      kind: 'tool',
      call: {
        name: 'slack_open_dm',
        arguments: { recipient: 'Grace Hopper' }
      }
    }
    const openedDm = await service.act('open DM with Grace Hopper')
    expect(openedDm.status).toBe('ok')
    expect(completed).toHaveLength(4)
    expect(completed[3].contactEvidence).toEqual([
      { platform: 'Slack', name: 'Grace Hopper', kind: 'person', detail: 'grace@example.com' }
    ])
    // 5. gmail_send_email edited during confirm uses the edited recipient
    directive = {
      kind: 'tool',
      call: {
        name: 'gmail_send_email',
        arguments: {
          recipient: 'Charles',
          subject: 'Follow-up',
          body: 'Confidential draft'
        }
      }
    }
    const pendingEdited = await service.act('send an email to Charles')
    await service.confirm(pendingEdited.planId ?? '', true, {
      to: ['edited@example.com']
    })
    expect(completed).toHaveLength(5)
    expect(completed[4].contactEvidence).toEqual([
      {
        platform: 'Gmail',
        name: 'edited@example.com',
        kind: 'person',
        detail: 'edited@example.com'
      }
    ])

    // 6. extractContactEvidence handles calendar, drive, slack handles, and filters secrets/reminders
    expect(
      extractContactEvidence('calendar_create_event', {
        title: 'Design sync',
        attendees: 'alice@example.com, Bob <bob@example.com>',
        description: 'Secret meeting notes'
      })
    ).toEqual([
      { platform: 'Google Calendar', name: 'alice@example.com', kind: 'person', detail: 'alice@example.com' },
      { platform: 'Google Calendar', name: 'Bob', kind: 'person', detail: 'bob@example.com' }
    ])
    expect(
      extractContactEvidence('drive_share_file', {
        file: 'Roadmap',
        email: 'carol@example.com',
        message: 'Private share note'
      })
    ).toEqual([
      { platform: 'Google Drive', name: 'carol@example.com', kind: 'person', detail: 'carol@example.com' }
    ])
    expect(
      extractContactEvidence('slack_send_message', {
        recipient: 'Alex',
        target_label: 'Alex Rivera',
        target_handle: 'arivera',
        message: 'Secret Slack message'
      })
    ).toEqual([
      { platform: 'Slack', name: 'Alex Rivera', kind: 'person', detail: '@arivera' }
    ])
    expect(
      extractContactEvidence('slack_reminder', {
        text: 'Ping Sarah about sk-secret-123'
      })
    ).toEqual([])
    expect(
      extractContactEvidence('gmail_send_email', {
        recipient_email: 'sk-should-be-filtered@example.com'
      })
    ).toEqual([])
  })

  it('swallows both synchronous throws and async rejections from onAgentTurnCompleted', async () => {
    const syncThrowService = new AssistantService({
      registry: new ToolRegistry(),
      planner: { plan: async () => ({ kind: 'answer', message: 'Sync safe.' }) },
      onAgentTurnCompleted: () => {
        throw new Error('sync boom')
      }
    })
    await expect(syncThrowService.act('hi')).resolves.toMatchObject({
      status: 'ok',
      message: 'Sync safe.'
    })

    const asyncRejectService = new AssistantService({
      registry: new ToolRegistry(),
      planner: { plan: async () => ({ kind: 'answer', message: 'Async safe.' }) },
      onAgentTurnCompleted: async () => {
        throw new Error('async boom')
      }
    })
    await expect(asyncRejectService.act('hi')).resolves.toMatchObject({
      status: 'ok',
      message: 'Async safe.'
    })
    await Promise.resolve()
  })

  it('maps every one of the 22 Composio backend tools in integration-actions.ts', () => {
    const noopCallTool = async () => ({ isError: false, text: '{}' })
    const allComposioTools = [
      ...createGmailTools({ callTool: noopCallTool }),
      ...createCalendarTools({ callTool: noopCallTool }),
      ...createSlackTools({ callTool: noopCallTool }),
      ...createDriveTools({ callTool: noopCallTool }),
      ...createNotionTools({ callTool: noopCallTool })
    ]

    expect(allComposioTools).toHaveLength(22)
    for (const tool of allComposioTools) {
      const mapping = getIntegrationToolMapping(tool.spec.name)
      expect(mapping, `Missing mapping for ${tool.spec.name}`).not.toBeNull()
    }
  })

  it('enforces shouldConfirmTool overrides in AssistantService.runAct() while keeping pinned deletes always pending', async () => {
    const calls: Array<{ slug: string; args: Record<string, unknown> }> = []
    const callTool = async (slug: string, args: Record<string, unknown>) => {
      calls.push({ slug, args })
      if (slug === 'GMAIL_FETCH_EMAILS') {
        return {
          isError: false,
          text: JSON.stringify({
            data: {
              messages: [
                {
                  messageId: 'm1',
                  threadId: 't1',
                  sender: 'Ada Lovelace <ada@example.com>',
                  subject: 'Notes',
                  snippet: 'Hello',
                  messageTimestamp: '1700000000000'
                }
              ]
            }
          })
        }
      }
      if (slug === 'GOOGLECALENDAR_EVENTS_LIST') {
        return {
          isError: false,
          text: JSON.stringify({
            items: [
              {
                id: 'evt-1',
                summary: 'Standup',
                start: { dateTime: '2026-12-07T09:00:00+00:00' },
                end: { dateTime: '2026-12-07T09:30:00+00:00' }
              }
            ]
          })
        }
      }
      if (slug === 'GOOGLEDRIVE_FIND_FILE') {
        return {
          isError: false,
          text: JSON.stringify({
            files: [{ id: 'file-1', name: 'Roadmap.docx' }]
          })
        }
      }
      return { isError: false, text: JSON.stringify({ ok: true }) }
    }

    const registry = new ToolRegistry()
    for (const tool of createGmailTools({ callTool })) registry.register(tool)
    for (const tool of createCalendarTools({ callTool })) registry.register(tool)
    for (const tool of createDriveTools({ callTool })) registry.register(tool)

    let overrides: Record<string, boolean> = {}
    let directive: Awaited<ReturnType<Planner['plan']>> = {
      kind: 'none',
      message: 'none'
    }
    const service = new AssistantService({
      registry,
      planner: { plan: async () => directive },
      shouldConfirmTool: (toolName, defaultRequiresConfirmation) =>
        shouldToolRequireConfirmation(toolName, defaultRequiresConfirmation, overrides)
    })

    // 1. Default/unset -> gmail_send_email asks permission and does not send yet
    directive = {
      kind: 'tool',
      call: {
        name: 'gmail_send_email',
        arguments: { recipient: 'Ada', subject: 'Hi', body: 'Hello Ada' }
      }
    }
    const pendingSend = await service.act('send email to Ada')
    expect(pendingSend.status).toBe('pending')
    expect(pendingSend.requiresConfirmation).toBe(true)
    expect(pendingSend.planId).toBeTruthy()
    expect(calls.some((c) => c.slug === 'GMAIL_SEND_EMAIL')).toBe(false)

    // 2. Toggle off ("Don't ask") -> very next call runs prepare() (resolves recipient) + executes immediately
    overrides = { 'gmail:send': false }
    calls.length = 0
    const immediateSend = await service.act('send email to Ada')
    expect(immediateSend.status).toBe('ok')
    expect(immediateSend.requiresConfirmation).toBeNull()
    expect(immediateSend.planId).toBeNull()
    expect(immediateSend.message).toContain('ada@example.com')
    expect(calls.some((c) => c.slug === 'GMAIL_SEND_EMAIL')).toBe(true)

    // 3. Toggle back on ("Ask permission") -> asks permission again immediately
    overrides = { 'gmail:send': true }
    calls.length = 0
    const reEnabledPending = await service.act('send email to Ada')
    expect(reEnabledPending.status).toBe('pending')
    expect(reEnabledPending.requiresConfirmation).toBe(true)
    expect(calls.some((c) => c.slug === 'GMAIL_SEND_EMAIL')).toBe(false)

    // 4. Pinned destructive deletes ALWAYS prompt even if overrides explicitly pass false
    overrides = {
      'googlecalendar:delete': false,
      'googlesuper:drive-delete': false
    }
    calls.length = 0
    directive = {
      kind: 'tool',
      call: { name: 'calendar_cancel_event', arguments: { query: 'Standup' } }
    }
    const pendingCalDelete = await service.act('cancel standup')
    expect(pendingCalDelete.status).toBe('pending')
    expect(pendingCalDelete.requiresConfirmation).toBe(true)
    expect(calls.some((c) => c.slug === 'GOOGLECALENDAR_DELETE_EVENT')).toBe(false)

    directive = {
      kind: 'tool',
      call: { name: 'drive_delete_file', arguments: { file: 'Roadmap' } }
    }
    const pendingDriveDelete = await service.act('delete Roadmap')
    expect(pendingDriveDelete.status).toBe('pending')
    expect(pendingDriveDelete.requiresConfirmation).toBe(true)
    expect(calls.some((c) => c.slug === 'GOOGLEDRIVE_DELETE_FILE')).toBe(false)
  })
})

describe('AssistantService scheduling & reminders integration', () => {
  const FIXED_NOW_MS = Date.UTC(2026, 6, 18, 12, 0, 0)

  function createSchedulingFixture() {
    resetReplayRecordsForTests()
    const db = openDatabase(':memory:')
    runMigrations(db)
    const store = new SchedulingStore(db)
    let remindersEnabled = true
    let visible: VisibleNotification | null = null
    let nowMs = FIXED_NOW_MS
    const sweeps: string[] = []
    const resolvedIds: string[] = []

    const scheduling: SchedulingToolRuntimeDeps = {
      store,
      getCurrentUserId: () => 'user-1',
      isRemindersEnabled: () => remindersEnabled,
      requestSweep: (reason) => sweeps.push(reason),
      getVisibleNotification: () => visible,
      noteNotificationResolved: (id) => {
        resolvedIds.push(id)
        if (visible?.notification.id === id) {
          visible = null
        }
      },
      getTimezone: () => 'UTC',
      getLanguage: () => 'en',
      now: () => nowMs
    }

    return {
      db,
      store,
      scheduling,
      sweeps,
      resolvedIds,
      setRemindersEnabled: (enabled: boolean) => {
        remindersEnabled = enabled
      },
      setVisible: (next: VisibleNotification | null) => {
        visible = next
      },
      setNow: (ms: number) => {
        nowMs = ms
      }
    }
  }

  it('validateArguments enforces finite number and boolean types alongside string and enum', () => {
    const spec: ToolSpec = {
      name: 'test_tool',
      description: 'test',
      parameters: {
        type: 'object',
        properties: {
          message: { type: 'string' },
          delay_minutes: { type: 'number' },
          show_list: { type: 'boolean' },
          repeat: { type: 'string', enum: ['none', 'daily'] }
        },
        required: ['message', 'show_list']
      },
      risk: 'read',
      requiresConfirmation: false
    }

    expect(
      validateArguments(spec, {
        message: 'Call mom',
        delay_minutes: 0.333,
        show_list: true,
        repeat: 'daily'
      })
    ).toBe(true)

    expect(
      validateArguments(spec, { message: 'Call mom', show_list: 'true' })
    ).toBe(false)
    expect(
      validateArguments(spec, {
        message: 'Call mom',
        show_list: false,
        delay_minutes: '10'
      })
    ).toBe(false)
    expect(
      validateArguments(spec, {
        message: 'Call mom',
        show_list: false,
        delay_minutes: Number.NaN
      })
    ).toBe(false)
    expect(
      validateArguments(spec, {
        message: 'Call mom',
        show_list: false,
        delay_minutes: Number.POSITIVE_INFINITY
      })
    ).toBe(false)
  })

  it('registers all 8 scheduling tools when scheduling is provided and stays graceful when omitted', async () => {
    // Without scheduling deps: no scheduling tools exposed
    const plainClient = new RecordingLlmClient()
    const plainService = new AssistantService({ client: plainClient })
    await plainService.act('hello')
    const plainNames = plainClient.seen?.map((s) => s.name) ?? []
    expect(plainNames).not.toContain('create_reminder')
    expect(plainNames).not.toContain('list_scheduled')

    // RulePlanner must NOT intercept reminder phrasing via regex
    const ruleResult = await new RulePlanner().plan('remind me in 10 minutes to call mom')
    expect(ruleResult.kind).toBe('none')

    // With scheduling deps: all 8 scheduling tools are exposed with requiresConfirmation: false
    const fixture = createSchedulingFixture()
    try {
      const recordingClient = new RecordingLlmClient()
      const service = new AssistantService({
        scheduling: fixture.scheduling,
        client: recordingClient,
        clock: () => new Date(FIXED_NOW_MS)
      })
      await service.act('hello')
      const names = recordingClient.seen?.map((s) => s.name) ?? []
      expect(names).toEqual(
        expect.arrayContaining([
          'create_reminder',
          'update_reminder',
          'snooze_notification',
          'dismiss_notification',
          'list_scheduled',
          'cancel_scheduled',
          'pause_scheduled',
          'resume_scheduled'
        ])
      )
      for (const spec of recordingClient.seen ?? []) {
        if (
          [
            'create_reminder',
            'update_reminder',
            'snooze_notification',
            'dismiss_notification',
            'list_scheduled',
            'cancel_scheduled',
            'pause_scheduled',
            'resume_scheduled'
          ].includes(spec.name)
        ) {
          expect(spec.requiresConfirmation).toBe(false)
        }
      }
    } finally {
      fixture.db.close()
    }
  })

  it('preserves structured schedule cards from list_scheduled(show_list=true) without synthesizeReadResult overwriting them, and synthesizes show_list=false lookups', async () => {
    const fixture = createSchedulingFixture()
    try {
      fixture.store.insertItem(
        {
          userId: 'user-1',
          kind: 'reminder',
          title: 'Reminder: Stand up',
          payload: { message: 'Stand up', recurrence: null, url: null },
          timezone: 'UTC',
          nextFireAtMs: FIXED_NOW_MS + 10 * 60_000
        },
        FIXED_NOW_MS
      )

      const chooseMock = vi.fn(async (prompt: string, specs: ToolSpec[]) => {
        if (specs.length > 0 && prompt.includes('what reminders')) {
          return {
            calls: [{ name: 'list_scheduled', arguments: { show_list: true } }],
            content: null
          }
        }
        if (specs.length > 0 && prompt.includes('Monday')) {
          return {
            calls: [{ name: 'list_scheduled', arguments: { show_list: false } }],
            content: null
          }
        }
        return {
          calls: [],
          content: 'No Monday reminder is set; you only have Stand up today.'
        }
      })

      const service = new AssistantService({
        scheduling: fixture.scheduling,
        client: { choose: chooseMock },
        clock: () => new Date(FIXED_NOW_MS)
      })

      // 1. show_list=true preserves schedule card & summary without extra synthesis LLM call
      const cardResponse = await service.act('what reminders do I have?')
      expect(chooseMock).toHaveBeenCalledTimes(1)
      expect(cardResponse.status).toBe('ok')
      expect(cardResponse.card).toMatchObject({
        kind: 'schedule',
        title: 'Reminders',
        trailing: '1'
      })
      expect(cardResponse.message).toBe('You have 1 scheduled reminder.')
      expect(cardResponse.spokenResponse).toBe('You have 1 scheduled reminder.')

      // 2. show_list=false has no card and is synthesized cleanly
      const lookupResponse = await service.act('is my Monday reminder set?')
      expect(chooseMock).toHaveBeenCalledTimes(3)
      expect(lookupResponse.status).toBe('ok')
      expect(lookupResponse.card).toBeNull()
      expect(lookupResponse.message).toBe(
        'No Monday reminder is set; you only have Stand up today.'
      )
    } finally {
      fixture.db.close()
    }
  })

  it('dynamically hides create_reminder/update_reminder when remindersEnabled is false and injects ACTIVE NOTIFICATION CARD per turn', async () => {
    const fixture = createSchedulingFixture()
    try {
      const seenToolNamesPerCall: string[][] = []
      const seenSystemPrompts: string[] = []
      let nextMode: 'create' | 'dismiss' | 'text' = 'create'

      const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as {
          messages: Array<{ role: string; content: string }>
          tools?: Array<{ function: { name: string } }>
        }
        if (String(init.body).includes('Choose which available category')) {
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: '{"categories":["reminders"]}' } }]
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        seenSystemPrompts.push(body.messages.find((m) => m.role === 'system')?.content ?? '')
        seenToolNamesPerCall.push((body.tools ?? []).map((t) => t.function.name))

        if (nextMode === 'create') {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: null,
                    tool_calls: [
                      {
                        id: 'c1',
                        type: 'function',
                        function: {
                          name: 'create_reminder',
                          arguments: JSON.stringify({
                            message: 'Call mom',
                            delay_minutes: 15
                          })
                        }
                      }
                    ]
                  }
                }
              ]
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        if (nextMode === 'dismiss') {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: null,
                    tool_calls: [
                      {
                        id: 'c2',
                        type: 'function',
                        function: { name: 'dismiss_notification', arguments: '{}' }
                      }
                    ]
                  }
                }
              ]
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        }
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'All clear.' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      })

      const service = new AssistantService({
        scheduling: fixture.scheduling,
        getLanguageModelConfig: () => ({
          provider: 'groq',
          apiKey: 'gsk_test',
          model: 'qwen/qwen3.8-27b',
          visionModel: 'qwen/qwen3.8-27b'
        }),
        groqFetch: fetchImpl as unknown as typeof fetch,
        clock: () => new Date(FIXED_NOW_MS)
      })

      // 1. Enabled by default -> create_reminder executes with replay dedup across turnContext attempts
      const created = await service.act('remind me in 15 minutes to call mom', null, {
        turnId: 'turn-abc',
        attempt: 0
      })
      expect(created.status).toBe('ok')
      expect(created.requiresConfirmation).toBeNull()
      expect(seenToolNamesPerCall[0]).toContain('create_reminder')
      expect(seenToolNamesPerCall[0]).toContain('update_reminder')
      expect(seenSystemPrompts[0]).toContain('Timezone: UTC')
      expect(seenSystemPrompts[0]).toContain('Local time:')
      expect(seenSystemPrompts[0]).not.toContain('ACTIVE NOTIFICATION CARD:')

      const replay = await service.act('remind me in 15 minutes to call mom', null, {
        turnId: 'turn-abc',
        attempt: 1
      })
      expect(replay.status).toBe('ok')
      expect(fixture.store.listItemsForUser('user-1')).toHaveLength(1)

      // 2. Disable reminders -> create_reminder & update_reminder omitted from LLM declarations; 6 management tools remain
      fixture.setRemindersEnabled(false)
      const notif = fixture.store.enqueueNotification(
        {
          userId: 'user-1',
          itemId: created.target ?? null,
          fireId: null,
          kind: 'reminder',
          title: 'Reminder',
          body: 'Call mom',
          spokenText: 'Hey, just a reminder: Call mom.',
          meta: null
        },
        FIXED_NOW_MS
      )
      fixture.setVisible({ notification: notif, visibleNow: true })

      nextMode = 'dismiss'
      const dismissed = await service.act('dismiss it')
      expect(dismissed.status).toBe('ok')
      expect(dismissed.message).toContain('Call mom')
      expect(seenToolNamesPerCall[2]).not.toContain('create_reminder')
      expect(seenToolNamesPerCall[2]).not.toContain('update_reminder')
      expect(seenToolNamesPerCall[2]).toEqual(
        expect.arrayContaining([
          'snooze_notification',
          'dismiss_notification',
          'list_scheduled',
          'cancel_scheduled',
          'pause_scheduled',
          'resume_scheduled'
        ])
      )
      expect(seenSystemPrompts[2]).toContain('ACTIVE NOTIFICATION CARD:')
      expect(seenSystemPrompts[2]).toContain('Call mom')

      // 3. Re-enable reminders after notification was dismissed -> card gone, create_reminder back
      fixture.setRemindersEnabled(true)
      nextMode = 'text'
      await service.act('thanks')
      expect(seenToolNamesPerCall[3]).toContain('create_reminder')
      expect(seenSystemPrompts[3]).not.toContain('ACTIVE NOTIFICATION CARD:')
    } finally {
      fixture.db.close()
    }
  })
})

describe('Phase 2B: Toggle gating, PromptInsert integration, OpenApp parity, and multimodal images', () => {
  it('filters registry specs by toggles, targetEditable, and create_prompt turn gate', () => {
    const registry = new ToolRegistry()
    registry.register(new OpenAppTool())
    registry.register(new EditTextTool())
    registry.register(new DraftReplyTool())
    registry.register(new CreatePromptTool())

    // Default toggles with selection and prompt keyword -> all 4 present.
    const allWithPrompt = registry.specsForContext({
      transcript: 'create a prompt to fix this',
      selectedText: 'hi',
      targetEditable: true,
      hasFreshStagedPrompt: false,
      toggles: DEFAULT_NATIVE_ACTION_TOGGLES,
      installedAppNames: ['Figma', 'Notion']
    })
    expect(allWithPrompt.map((s) => s.name)).toEqual([
      'create_prompt',
      'draft_reply',
      'edit_text',
      'open_app'
    ])
    const openSpec = allWithPrompt.find((s) => s.name === 'open_app')!
    expect(openSpec.description).toContain('Figma')
    expect(openSpec.description).toContain('Notion')

    // Without 'prompt' word and without fresh staged prompt -> create_prompt hidden.
    const noPromptWord = registry.specsForContext({
      transcript: 'make it shorter',
      selectedText: 'hi',
      targetEditable: true,
      hasFreshStagedPrompt: false,
      toggles: DEFAULT_NATIVE_ACTION_TOGGLES
    })
    expect(noPromptWord.map((s) => s.name)).not.toContain('create_prompt')

    // Japanese prompt word or fresh staged prompt -> create_prompt offered.
    const jpPrompt = registry.specsForContext({
      transcript: 'プロンプトを作って',
      toggles: DEFAULT_NATIVE_ACTION_TOGGLES
    })
    expect(jpPrompt.map((s) => s.name)).toContain('create_prompt')

    const followUp = registry.specsForContext({
      transcript: 'make it more concise',
      hasFreshStagedPrompt: true,
      toggles: DEFAULT_NATIVE_ACTION_TOGGLES
    })
    expect(followUp.map((s) => s.name)).toContain('create_prompt')

    // Non-editable target hides edit_text but keeps draft_reply.
    const nonEditable = registry.specsForContext({
      transcript: 'rewrite this',
      selectedText: 'read only message',
      targetEditable: false,
      toggles: DEFAULT_NATIVE_ACTION_TOGGLES
    })
    expect(nonEditable.map((s) => s.name)).not.toContain('edit_text')
    expect(nonEditable.map((s) => s.name)).toContain('draft_reply')

    // All four native toggles OFF -> none of the 4 tools offered.
    const allOff = registry.specsForContext({
      transcript: 'create a prompt and open figma',
      selectedText: 'hi',
      targetEditable: true,
      hasFreshStagedPrompt: true,
      toggles: {
        openApp: false,
        editText: false,
        insertText: false,
        createPrompt: false
      }
    })
    expect(allOff).toEqual([])
  })

  it('respects openApp and editText toggles in RulePlanner', async () => {
    const openDisabled = new RulePlanner()
    const noOpen = await openDisabled.plan('open notepad', {
      toggles: { ...DEFAULT_NATIVE_ACTION_TOGGLES, openApp: false }
    })
    expect(noOpen.kind).toBe('none')

    const editDisabled = new RulePlanner()
    const noEdit = await editDisabled.plan('rewrite this', {
      selectedText: 'hello world',
      toggles: { ...DEFAULT_NATIVE_ACTION_TOGGLES, editText: false }
    })
    expect(noEdit.kind).toBe('none')
    if (noEdit.kind === 'none') {
      expect(noEdit.message).not.toContain('Connect an AI model')
      expect(noEdit.message).not.toContain('AI model')
    }
  })

  it('throws exact guard errors from tools directly and surfaces error responses in AssistantService.act', async () => {
    const baseCtx = {
      executor: new WindowsActionExecutor({ launch: vi.fn(async () => {}) }, vi.fn(async () => {})),
      history: new FakeHistory() as unknown as SqliteHistoryStore,
      now: () => new Date(),
      promptInsert: new PromptInsertService()
    }

    await expect(
      new OpenAppTool().run(
        { app: 'Notepad' },
        { ...baseCtx, toggles: { ...DEFAULT_NATIVE_ACTION_TOGGLES, openApp: false } }
      )
    ).rejects.toThrow('Open app is turned off in Agent settings.')

    expect(() =>
      new EditTextTool().run(
        { new_text: 'Updated' },
        {
          ...baseCtx,
          selectedText: 'Original',
          toggles: { ...DEFAULT_NATIVE_ACTION_TOGGLES, editText: false }
        }
      )
    ).toThrow('Edit selected text is turned off in Agent settings.')

    expect(() =>
      new EditTextTool().run(
        { new_text: 'Updated' },
        {
          ...baseCtx,
          selectedText: 'Original',
          targetEditable: false,
          toggles: DEFAULT_NATIVE_ACTION_TOGGLES
        }
      )
    ).toThrow(/editable text field/i)

    expect(() =>
      new DraftReplyTool().run(
        { text: 'Draft reply' },
        { ...baseCtx, toggles: { ...DEFAULT_NATIVE_ACTION_TOGGLES, insertText: false } }
      )
    ).toThrow('Point and ask about your screen is turned off in Agent settings.')

    expect(() =>
      new CreatePromptTool().run(
        { prompt: 'Do something' },
        { ...baseCtx, toggles: { ...DEFAULT_NATIVE_ACTION_TOGGLES, createPrompt: false } }
      )
    ).toThrow('Create prompt is turned off in Agent settings.')

    // Also verify service.act handles forced disabled tool calls cleanly without 502.
    const registry = new ToolRegistry()
    registry.register(new OpenAppTool())
    registry.register(new EditTextTool())
    registry.register(new DraftReplyTool())
    registry.register(new CreatePromptTool())

    let forcedCall: { name: string; arguments: Record<string, unknown> } = {
      name: 'open_app',
      arguments: { app: 'Notepad' }
    }
    const forcedPlanner: Planner = {
      plan: async () => ({ kind: 'tool', call: forcedCall })
    }
    let toggles: NativeActionToggles = {
      ...DEFAULT_NATIVE_ACTION_TOGGLES,
      openApp: false,
      editText: false,
      insertText: false,
      createPrompt: false
    }
    const service = new AssistantService({
      registry,
      planner: forcedPlanner,
      client: new ScriptedLlmClient({ calls: [], content: 'Unexpected recovery' }),
      executor: baseCtx.executor,
      getNativeActionToggles: () => toggles
    })

    const resOpen = await service.act('open notepad')
    expect(resOpen.status).toBe('error')
    expect(resOpen.message).toBe('Open app is turned off in Agent settings.')

    forcedCall = { name: 'edit_text', arguments: { new_text: 'Updated' } }
    const resEdit = await service.act('rewrite', 'Original')
    expect(resEdit.status).toBe('error')
    expect(resEdit.message).toBe('Edit selected text is turned off in Agent settings.')

    toggles = { ...DEFAULT_NATIVE_ACTION_TOGGLES }
    const resNonEditable = await service.act('rewrite', 'Original', {
      targetEditable: false
    })
    expect(resNonEditable.status).toBe('error')
    expect(resNonEditable.message).toMatch(/editable text field/i)

    toggles = { ...DEFAULT_NATIVE_ACTION_TOGGLES, insertText: false }
    forcedCall = { name: 'draft_reply', arguments: { text: 'Hello' } }
    const resDraft = await service.act('draft a reply')
    expect(resDraft.status).toBe('error')
    expect(resDraft.message).toBe('Point and ask about your screen is turned off in Agent settings.')

    toggles = { ...DEFAULT_NATIVE_ACTION_TOGGLES, createPrompt: false }
    forcedCall = { name: 'create_prompt', arguments: { prompt: 'Test' } }
    const resPrompt = await service.act('create a prompt')
    expect(resPrompt.status).toBe('error')
    expect(resPrompt.message).toBe('Create prompt is turned off in Agent settings.')
  })

  it('gates LOOK_AT_SCREEN_SPEC and askScreen on toggles.insertText', async () => {
    const registry = new ToolRegistry()
    const recordedSpecs: ToolSpec[][] = []
    let nextReply: LlmReply = { calls: [], content: 'Done.' }
    const recordingClient: LlmClient = {
      async choose(_t, specs) {
        recordedSpecs.push(specs)
        return nextReply
      }
    }

    let toggles: NativeActionToggles = { ...DEFAULT_NATIVE_ACTION_TOGGLES }
    const visionAnswer = vi.fn(async () => 'Screen answer')
    const service = new AssistantService({
      registry,
      planner: new GroqPlanner(registry, recordingClient),
      visionClient: { answer: visionAnswer },
      getNativeActionToggles: () => toggles
    })

    await service.act('hello')
    expect(recordedSpecs[0].some((s) => s.name === 'look_at_screen')).toBe(true)

    toggles = { ...DEFAULT_NATIVE_ACTION_TOGGLES, insertText: false }
    await service.act('look at my screen')
    expect(recordedSpecs[1].some((s) => s.name === 'look_at_screen')).toBe(false)

    // Even if an uncooperative model forces look_at_screen when disabled, block it.
    nextReply = { calls: [{ name: 'look_at_screen', arguments: { question: 'what is here?' } }], content: null }
    const lookBlocked = await service.act('what is on screen')
    expect(lookBlocked.status).toBe('error')
    expect(lookBlocked.message).toBe('Point and ask about your screen is turned off in Agent settings.')

    // askScreen must reject immediately before calling visionClient.
    await expect(
      service.askScreen({
        question: 'what is on screen?',
        imageBase64: PNG_BASE64,
        marked: false
      })
    ).rejects.toThrow('Point and ask about your screen is turned off in Agent settings.')
    expect(visionAnswer).not.toHaveBeenCalled()
  })

  it('executes draft_reply and create_prompt cleanly with silent TTS and structured payloads', async () => {
    const registry = new ToolRegistry()
    registry.register(new DraftReplyTool())
    registry.register(new CreatePromptTool())
    const promptInsert = new PromptInsertService()

    const replies: LlmReply[] = []
    const clientCalls: Array<{ specs: string[]; imagesCount: number }> = []
    const client: LlmClient = {
      async choose(_t, specs, _h, _sel, _notif, images) {
        clientCalls.push({
          specs: specs.map((s) => s.name),
          imagesCount: images?.length ?? 0
        })
        return replies.shift() ?? { calls: [], content: 'Should not synthesize.' }
      }
    }

    const service = new AssistantService({
      registry,
      planner: new GroqPlanner(registry, client),
      promptInsert
    })

    // 1. draft_reply stages text without TTS synthesis
    replies.push({
      calls: [{ name: 'draft_reply', arguments: { text: '  Sounds great, thank you!  ' } }],
      content: null
    })
    const draftRes = await service.act('reply politely', 'Can you review this?')
    expect(draftRes.status).toBe('ok')
    expect(draftRes.action).toBe('draft_reply')
    expect(draftRes.text).toBe('Sounds great, thank you!')
    expect(draftRes.draftId).toBeTruthy()
    expect(draftRes.spokenResponse).toBeNull()
    expect(clientCalls).toHaveLength(1)
    expect(promptInsert.getStagedDraft()?.text).toBe('Sounds great, thank you!')

    // 2. create_prompt stages prompt with turnShots and preserves selection on wording revision
    const shot1: TurnShot = {
      badge: 1,
      appName: 'VS Code',
      windowTitle: 'App.tsx',
      data: Buffer.from('jpg-1'),
      thumbDataUrl: 'data:image/jpeg;base64,MQ==',
      capturedAtMs: 100
    }
    const shot2: TurnShot = {
      badge: 2,
      appName: 'Browser',
      windowTitle: 'Preview',
      data: Buffer.from('jpg-2'),
      thumbDataUrl: 'data:image/jpeg;base64,Mg==',
      capturedAtMs: 200
    }
    replies.push({
      calls: [
        {
          name: 'create_prompt',
          arguments: { prompt: 'Compare [img 2]', screenshot_badges: [2] }
        }
      ],
      content: null
    })
    const promptRes = await service.act('write a prompt for screenshot 2', null, {
      turnShots: [shot1, shot2],
      images: [{ imageBase64: PNG_BASE64, mimeType: 'image/png', label: 'Screenshot 1' }]
    })
    expect(promptRes.status).toBe('ok')
    expect(promptRes.action).toBe('create_prompt')
    expect(promptRes.prompt).toBe('Compare [img 2]')
    expect(promptRes.promptId).toBeTruthy()
    expect(promptRes.shots?.map((s) => s.badge)).toEqual([2])
    expect(promptRes.availableBadges).toEqual([1, 2])
    expect(promptRes.spokenResponse).toBeNull()
    expect(clientCalls).toHaveLength(2)
    expect(clientCalls[1].specs).toContain('create_prompt')
    expect(clientCalls[1].imagesCount).toBe(1)

    // 3. Follow-up revision without "prompt" keyword or turnShots keeps create_prompt available and reuses badge [2]
    replies.push({
      calls: [
        {
          name: 'create_prompt',
          arguments: { prompt: 'Compare the layout in [img 2] carefully.' }
        }
      ],
      content: null
    })
    const revisedRes = await service.act('make that clearer')
    expect(clientCalls[2].specs).toContain('create_prompt')
    expect(revisedRes.status).toBe('ok')
    expect(revisedRes.prompt).toBe('Compare the layout in [img 2] carefully.')
    expect(revisedRes.shots?.map((s) => s.badge)).toEqual([2])
  })

  it('supports VoiceOS open_app utterance variants, direct URLs, fallback URLs, miss hints, and sync cached app names', async () => {
    expect(planAction('switch to Slack')).toMatchObject({ action: 'open_app', target: 'slack' })
    expect(planAction('bring up Notion')).toMatchObject({ action: 'open_app', target: 'notion' })
    expect(planAction('open the Figma app')).toMatchObject({ action: 'open_app', target: 'figma' })
    expect(planAction('open https://Linear.app/Work')).toMatchObject({
      action: 'open_app',
      target: 'https://Linear.app/Work'
    })

    const openedUrls: string[] = []
    const launchedApps: string[] = []
    const executor = new WindowsActionExecutor(
      {
        async launch(app: string): Promise<void> {
          if (app.toLowerCase() === 'linear') {
            throw Object.assign(new Error(`${app} is not installed.`), {
              name: 'AppNotInstalledError'
            })
          }
          launchedApps.push(app)
        }
      },
      async (url: string) => {
        openedUrls.push(url)
      }
    )

    // Direct http(s) URL skips catalog and opens URL.
    await executor.openApp('https://Linear.app/Work')
    expect(openedUrls).toEqual(['https://Linear.app/Work'])
    expect(launchedApps).toEqual([])

    // Fallback url opens when app is missing.
    await executor.openApp('Linear', { url: 'https://linear.app' })
    expect(openedUrls).toEqual(['https://Linear.app/Work', 'https://linear.app'])

    // Missing app without fallback URL throws VoiceOS structured miss hint.
    await expect(executor.openApp('Linear')).rejects.toThrow(
      /not installed.*no website was provided/i
    )

    // Sync cached app names on WindowsAppCatalog returns [] before refresh and names once cached.
    const catalog = new WindowsAppCatalog()
    expect(catalog.getCachedAppNames()).toEqual([])
    const internal = catalog as unknown as {
      entries: Array<{ name: string; command: string; aliases: string[] }> | null
      entriesAt: number
    }
    internal.entries = [
      { name: 'Figma', command: 'C:\\Figma.exe', aliases: ['figma'] }
    ]
    internal.entriesAt = Date.now()
    const cachedNames = catalog.getCachedAppNames()
    expect(cachedNames).toContain('Figma')
  })

  it('forwards multimodal images through AssistantService.act and ProviderLlmClient only when insertText is enabled', async () => {
    const fetchBodies: Array<Record<string, unknown>> = []
    const workerBodies: Array<Record<string, unknown>> = []
    const openAiFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      fetchBodies.push(body)
      if (JSON.stringify(body).includes('Choose which available category')) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { role: 'assistant', content: '{"categories":["screen"]}' } }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      workerBodies.push(body)
      return new Response(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content: 'I see the image.' } }]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })

    let toggles: NativeActionToggles = { ...DEFAULT_NATIVE_ACTION_TOGGLES }
    const activeConfig: ActiveLanguageModelConfig = {
      provider: 'openai',
      apiKey: 'sk-test-123',
      model: 'gpt-4o',
      visionModel: 'gpt-4o'
    }

    const service = new AssistantService({
      registry: new ToolRegistry(),
      getLanguageModelConfig: () => activeConfig,
      providerFetch: openAiFetch as unknown as typeof fetch,
      getNativeActionToggles: () => toggles
    })

    const resOn = await service.act('what is in this shot?', null, {
      images: [{ imageBase64: PNG_BASE64, mimeType: 'image/png', label: 'Screenshot 1' }]
    })
    expect(resOn.status).toBe('ok')
    expect(openAiFetch).toHaveBeenCalledTimes(2)
    const serializedOn = JSON.stringify(workerBodies[0])
    expect(serializedOn).toContain(`data:image/png;base64,${PNG_BASE64}`)

    // With insertText disabled, images must NOT be forwarded.
    toggles = { ...DEFAULT_NATIVE_ACTION_TOGGLES, insertText: false }
    const resOff = await service.act('what is in this shot?', null, {
      images: [{ imageBase64: PNG_BASE64, mimeType: 'image/png', label: 'Screenshot 1' }]
    })
    expect(resOff.status).toBe('ok')
    expect(openAiFetch).toHaveBeenCalledTimes(3)
    const serializedOff = JSON.stringify(workerBodies[1])
    expect(serializedOff).not.toContain(PNG_BASE64)
  })

  it('emits speech_ready stage as soon as ⟦VOICE⟧ finishes streaming in direct answers, read synthesis, and askScreen', async () => {
    const registry = new ToolRegistry()
    registry.register({
      spec: {
        name: 'inbox_lookup',
        description: 'Read inbox items',
        parameters: { type: 'object', properties: {}, required: [] },
        risk: 'read',
        requiresConfirmation: false,
        category: 'gmail'
      },
      run: () => ({
        status: 'ok',
        action: 'inbox_lookup',
        message: 'Raw payload with long body and technical URLs https://example.com/thread/999',
        text: 'Raw payload with long body and technical URLs https://example.com/thread/999'
      })
    })

    const stages: TurnStage[] = []
    let sawSpeechBeforeFinish = false
    const client: LlmClient = {
      async complete() {
        return '{"categories":["chat"]}'
      },
      async choose(_transcript, _specs, _h, _sel, _notif, _img, _req, onTextDelta) {
        onTextDelta?.('⟦VOICE⟧ Here is your short spoken update.\n')
        sawSpeechBeforeFinish = stages.some(
          (stage) =>
            stage.kind === 'speech_ready' && stage.text === 'Here is your short spoken update.'
        )
        onTextDelta?.('LIVE_RESPONSE: Detailed written notes with technical details.')
        return {
          calls: [],
          content:
            '⟦VOICE⟧ Here is your short spoken update.\nLIVE_RESPONSE: Detailed written notes with technical details.'
        }
      }
    }

    let sawVisionSpeechBeforeFinish = false
    const visionClient: VisionClient = {
      async answer(req) {
        req.onTextDelta?.('⟦VOICE⟧ Your screen shows the settings tab.\n')
        sawVisionSpeechBeforeFinish = stages.some(
          (stage) =>
            stage.kind === 'speech_ready' &&
            stage.text === 'Your screen shows the settings tab.'
        )
        req.onTextDelta?.('LIVE_RESPONSE: Settings > General is visible on screen.')
        return '⟦VOICE⟧ Your screen shows the settings tab.\nLIVE_RESPONSE: Settings > General is visible on screen.'
      }
    }

    const service = new AssistantService({
      registry,
      planner: new GroqPlanner(registry, client),
      client,
      visionClient,
      onTurnStage: (stage) => stages.push(stage)
    })

    // 1. Direct answer turn emits speech_ready before choose returns
    const directRes = await service.act('what is new?')
    expect(directRes.spokenResponse).toBe('Here is your short spoken update.')
    expect(sawSpeechBeforeFinish).toBe(true)

    // 2. Verbatim request suppresses early speech_ready
    stages.length = 0
    sawSpeechBeforeFinish = false
    const verbatimRes = await service.act('read this verbatim')
    expect(verbatimRes.spokenResponse).toBe('Detailed written notes with technical details.')
    expect(stages.some((stage) => stage.kind === 'speech_ready')).toBe(false)

    // 3. Read-tool synthesis via synthesizeReadResult emits speech_ready early
    stages.length = 0
    sawSpeechBeforeFinish = false
    const readClient: LlmClient = {
      async complete() {
        return '{"categories":["gmail"]}'
      },
      async choose(_transcript, specs, _h, _sel, _notif, _img, _req, onTextDelta) {
        if (specs.length > 0) {
          return { calls: [{ name: 'inbox_lookup', arguments: {} }], content: null }
        }
        onTextDelta?.('⟦VOICE⟧ You have one unread thread.\n')
        sawSpeechBeforeFinish = stages.some(
          (stage) =>
            stage.kind === 'speech_ready' && stage.text === 'You have one unread thread.'
        )
        onTextDelta?.('LIVE_RESPONSE: Check https://example.com/thread/999 for details.')
        return {
          calls: [],
          content:
            '⟦VOICE⟧ You have one unread thread.\nLIVE_RESPONSE: Check https://example.com/thread/999 for details.'
        }
      }
    }
    const readService = new AssistantService({
      registry,
      planner: new GroqPlanner(registry, readClient),
      client: readClient,
      onTurnStage: (stage) => stages.push(stage)
    })
    const readRes = await readService.act('summarize my inbox')
    expect(readRes.spokenResponse).toBe('You have one unread thread.')
    expect(sawSpeechBeforeFinish).toBe(true)

    // 4. Screen Q&A (askScreen) emits speech_ready before visionClient resolves
    stages.length = 0
    const screenRes = await service.askScreen({
      question: 'what is open?',
      imageBase64: PNG_BASE64,
      marked: false
    })
    expect(screenRes.spokenResponse).toBe('Your screen shows the settings tab.')
    expect(sawVisionSpeechBeforeFinish).toBe(true)
  })
})
