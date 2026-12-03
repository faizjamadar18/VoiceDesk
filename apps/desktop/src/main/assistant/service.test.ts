/**
 * Tests for AssistantService's Composio integration surface.
 *
 * The Composio integration is faked as a structurally-typed object cast to the
 * real type, so these tests never import Electron or the Composio SDK; they
 * never touch the network.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HistoryRecord, NewHistoryRecord } from '../../shared/types'
import type { SqliteHistoryStore } from '../history/sqlite-store'
import {
  LANGUAGE_MODEL_NOT_CONNECTED_MESSAGE,
  type ActiveLanguageModelConfig
} from '../language-model-service'
import { clearProviderLatches } from '../language-providers'
import type { ComposioIntegration } from './composio/integration'
import type { ComposioStatus } from './composio/types'
import { GroqPlanner, RulePlanner } from './planner'
import { ToolRegistry } from './registry'
import { AssistantService, emptyIntegrationsStatus } from './service'
import { EditTextTool } from './tools'
import type {
  ChatTurn,
  LlmClient,
  LlmReply,
  Planner,
  Tool,
  ToolSpec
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
      "The user asked: summarize my DP notes. The tool 'notion_read_page' returned: DP\n\n- Project Alpha is launching on Monday\n- Beta testing starts Friday. Provide a concise, clear spoken answer and response directly answering the user based on the tool result.",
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
      model: 'openai/gpt-oss-20b'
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

    // Switching to a vision-capable Groq model enables Screen Q&A with that model.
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
    expect(seenRequests[1]).toEqual({
      auth: 'Bearer gsk_dynamic_1',
      model: 'meta-llama/llama-4-scout-17b-16e-instruct'
    })

    // Disconnect at runtime and confirm immediate re-gating.
    activeConfig = null
    const afterDisconnect = await service.act('open notepad')
    expect(afterDisconnect.status).toBe('error')
    expect(afterDisconnect.message).toBe(LANGUAGE_MODEL_NOT_CONNECTED_MESSAGE)

    // Reconnect with a different key and model without restart.
    activeConfig = {
      provider: 'groq',
      apiKey: 'gsk_dynamic_2',
      model: 'openai/gpt-oss-20b',
      visionModel: 'openai/gpt-oss-20b'
    }
    const afterReconnect = await service.act('hello again')
    expect(afterReconnect.status).toBe('ok')
    expect(seenRequests[2]).toEqual({
      auth: 'Bearer gsk_dynamic_2',
      model: 'openai/gpt-oss-20b'
    })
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
        actionLabel: 'read a Notion page'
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

    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      urls.push(url)
      const headers = init.headers as Record<string, string>
      authHeaders.push(headers.Authorization)
      if (url.includes('/v1/messages')) {
        return new Response(
          JSON.stringify({
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: 'Anthropic reply.' }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (url.endsWith('/responses')) {
        return new Response(
          JSON.stringify({
            object: 'response',
            status: 'completed',
            output: [{ type: 'message', content: [{ type: 'output_text', text: 'Responses reply.' }] }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (urls.length === 1) {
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
        JSON.stringify({ choices: [{ message: { content: 'Completions reply.' } }] }),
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
    expect(urls[2]).toBe('https://api.anthropic.com/v1/messages')

    // 3. Switch to custom_* without API key (completions).
    activeConfig = {
      provider: 'custom_1700000000000',
      apiKey: '',
      model: 'llama3.2',
      visionModel: 'llama3.2',
      baseUrl: 'http://localhost:11434/v1',
      customApiFormat: 'completions'
    }
    expect(service.plannerStatus()).toEqual({
      provider: 'custom_1700000000000',
      configured: true,
      model: 'llama3.2'
    })
    const customCompRes = await service.act('hello')
    expect(customCompRes.message).toBe('Completions reply.')
    expect(urls[3]).toBe('http://localhost:11434/v1/chat/completions')
    expect(authHeaders[3]).toBeUndefined()

    // 4. Mutate custom_* baseUrl and customApiFormat -> cache must invalidate immediately.
    activeConfig = {
      ...activeConfig,
      baseUrl: 'http://127.0.0.1:9000/v1',
      customApiFormat: 'responses'
    }
    const customRespRes = await service.act('hello')
    expect(customRespRes.message).toBe('Responses reply.')
    expect(urls[4]).toBe('http://127.0.0.1:9000/v1/responses')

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
