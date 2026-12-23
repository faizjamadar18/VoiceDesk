import { describe, expect, it } from 'vitest'
import { DEFAULT_NATIVE_ACTION_TOGGLES } from '../../shared/types'
import { ROUTER_SYSTEM_PROMPT } from './category-router'
import { buildAssistantSystemPrompt, GroqRequestTooLargeError } from './groq'
import { GroqPlanner } from './planner'
import { ToolRegistry } from './registry'
import { estimateTokens } from './tool-menu'
import {
  DraftReplyTool,
  EditTextTool,
  OpenAppTool,
  TypeTextTool,
  WebSearchTool
} from './tools'
import type {
  AssistantTurnImage,
  ChatTurn,
  LlmClient,
  LlmReply,
  Tool,
  ToolSpec,
  TurnStage
} from './types'

function fakeTool(name: string, category: string): Tool {
  return {
    spec: {
      name,
      description: `${name} tool`,
      parameters: { type: 'object', properties: {}, required: [] },
      risk: 'read',
      requiresConfirmation: false,
      category
    },
    run: () => ({ status: 'ok', action: name, message: 'Done.' })
  }
}

function registryWith(...tools: Tool[]): ToolRegistry {
  const registry = new ToolRegistry()
  for (const tool of tools) {
    registry.register(tool)
  }
  return registry
}

interface RouterRecord {
  kind: 'router'
  prompt: string
  system?: string
}

interface WorkerRecord {
  kind: 'worker'
  transcript: string
  specs: ToolSpec[]
  history: ChatTurn[]
  selectedText?: string | null
  activeNotificationContext?: string | null
  images?: readonly AssistantTurnImage[] | null
  requireTool?: boolean
}

type CallRecord = RouterRecord | WorkerRecord

/** Records the router prompt and the worker request; no network, no key. */
class TwoCallClient implements LlmClient {
  readonly records: CallRecord[] = []
  routeReply: string | Error = '{"categories":["chat"]}'
  workerReplies: Array<LlmReply | Error> = []
  workerCalls = 0

  async complete(
    prompt: string,
    options?: { system?: string; maxTokens?: number; temperature?: number }
  ): Promise<string> {
    this.records.push({ kind: 'router', prompt, system: options?.system })
    if (this.routeReply instanceof Error) throw this.routeReply
    return this.routeReply
  }

  async choose(
    transcript: string,
    specs: ToolSpec[],
    history: ChatTurn[] = [],
    selectedText?: string | null,
    activeNotificationContext?: string | null,
    images?: readonly AssistantTurnImage[] | null,
    requireTool = false,
    onTextDelta?: (delta: string) => void
  ): Promise<LlmReply> {
    this.records.push({
      kind: 'worker',
      transcript,
      specs,
      history,
      selectedText,
      activeNotificationContext,
      images,
      requireTool
    })
    this.workerCalls += 1
    const next = this.workerReplies.shift()
    const reply = next ?? { calls: [], content: null }
    if (reply instanceof Error) throw reply
    if (reply.content && onTextDelta) {
      onTextDelta(reply.content)
    }
    return reply
  }

  get routerRecords(): RouterRecord[] {
    return this.records.filter(
      (record): record is RouterRecord => record.kind === 'router'
    )
  }

  get workerRecords(): WorkerRecord[] {
    return this.records.filter(
      (record): record is WorkerRecord => record.kind === 'worker'
    )
  }
}

/** Records the worker request only, like the pre-router test fakes. */
class WorkerOnlyClient implements LlmClient {
  seen: ToolSpec[] = []

  async choose(_transcript: string, specs: ToolSpec[]): Promise<LlmReply> {
    this.seen = specs
    return { calls: [], content: 'Hello.' }
  }
}

describe('GroqPlanner two-call selection', () => {
  it('makes two calls, and call 1 carries no tools, selection, images, app names or history', async () => {
    const registry = registryWith(
      new OpenAppTool(),
      fakeTool('slack_send_message', 'slack')
    )
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["apps"]}'
    client.workerReplies = [
      { calls: [{ name: 'open_app', arguments: { app: 'Slack' } }], content: null }
    ]
    const stages: TurnStage[] = []
    const planner = new GroqPlanner(registry, client, () => [
      { role: 'user', content: 'FULL EARLIER TURN' },
      { role: 'assistant', content: 'Opened Slack.\nMORE DETAIL' }
    ])

    const directive = await planner.plan('open Slack', {
      selectedText: 'SECRET SELECTION',
      images: [{ imageBase64: 'AAAA', mimeType: 'image/png' }],
      installedAppNames: ['SecretApp'],
      activeNotificationContext: 'ACTIVE NOTIFICATION CARD: take out the bins',
      onStage: (stage) => stages.push(stage)
    })

    expect(directive).toEqual({
      kind: 'tool',
      call: { name: 'open_app', arguments: { app: 'Slack' } }
    })
    expect(client.routerRecords).toHaveLength(1)
    expect(client.workerRecords).toHaveLength(1)

    const router = client.routerRecords[0]
    expect(router.system).toBe(ROUTER_SYSTEM_PROMPT)
    expect('specs' in router).toBe(false)
    expect(router.prompt).not.toContain('SECRET SELECTION')
    expect(router.prompt).not.toContain('AAAA')
    expect(router.prompt).not.toContain('SecretApp')
    expect(router.prompt).not.toContain('FULL EARLIER TURN')
    expect(router.prompt).not.toContain('MORE DETAIL')
    expect(router.prompt).toContain('previous action: Opened Slack.')
    expect(router.prompt).not.toContain('slack_send_message')
    expect(router.prompt).toContain('text selected: yes')
    expect(router.prompt).toContain('screenshot attached: yes')
    expect(router.prompt).toContain('reminder visible: yes')

    expect(stages).toEqual([
      { kind: 'routing' },
      { kind: 'route', categories: ['apps'] }
    ])
  })

  it('offers only the chosen category to call 2', async () => {
    const registry = registryWith(
      new OpenAppTool(),
      new TypeTextTool(),
      new WebSearchTool()
    )
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["writing"]}'
    client.workerReplies = [
      { calls: [{ name: 'type_text', arguments: { text: 'hi' } }], content: null }
    ]
    const planner = new GroqPlanner(registry, client)

    await planner.plan('write hi')

    expect(client.workerRecords[0].specs.map((spec) => spec.name)).toEqual([
      'type_text'
    ])
  })

  it('routes "open Slack" to apps and offers open_app, not Slack tools', async () => {
    const registry = registryWith(
      new OpenAppTool(),
      fakeTool('slack_send_message', 'slack'),
      fakeTool('slack_read_messages', 'slack')
    )
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["apps"]}'
    client.workerReplies = [
      { calls: [{ name: 'open_app', arguments: { app: 'Slack' } }], content: null }
    ]
    const planner = new GroqPlanner(registry, client)

    await planner.plan('open Slack')

    const offered = client.workerRecords[0].specs.map((spec) => spec.name)
    expect(offered).toContain('open_app')
    expect(offered).not.toContain('slack_send_message')
    expect(offered).not.toContain('slack_read_messages')
  })

  it('routes "send a Slack message" to slack', async () => {
    const registry = registryWith(
      new OpenAppTool(),
      fakeTool('slack_send_message', 'slack')
    )
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["slack"]}'
    client.workerReplies = [
      {
        calls: [
          { name: 'slack_send_message', arguments: { text: 'hello' } }
        ],
        content: null
      }
    ]
    const planner = new GroqPlanner(registry, client)

    const directive = await planner.plan('send a Slack message')

    expect(client.workerRecords[0].specs.map((spec) => spec.name)).toEqual([
      'slack_send_message'
    ])
    expect(directive).toEqual({
      kind: 'tool',
      call: { name: 'slack_send_message', arguments: { text: 'hello' } }
    })
  })

  it('does not allow immediate delivery when explicitly asked to schedule a Slack message', async () => {
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["slack","reminders"]}'
    client.workerReplies = [{ calls: [{ name: 'slack_send_message', arguments: { text: 'hello' } }], content: null }]
    const planner = new GroqPlanner(registryWith(fakeTool('slack_send_message', 'slack'), fakeTool('slack_schedule_message', 'slack')), client)
    const result = await planner.plan('Schedule a Slack message to #general for 9am tomorrow saying hello')
    expect(result.kind).not.toBe('tool')
  })

  it('routes "draft a reply here" with a selection to writing', async () => {
    const registry = registryWith(
      new OpenAppTool(),
      new DraftReplyTool(),
      new EditTextTool()
    )
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["writing"]}'
    client.workerReplies = [
      {
        calls: [{ name: 'draft_reply', arguments: { text: 'Sure.' } }],
        content: null
      }
    ]
    const planner = new GroqPlanner(registry, client)

    await planner.plan('draft a reply here', {
      selectedText: 'Can you review this?',
      targetEditable: true
    })

    const offered = client.workerRecords[0].specs.map((spec) => spec.name)
    expect(offered).toContain('draft_reply')
    expect(offered).toContain('edit_text')
    expect(offered).not.toContain('open_app')
  })

  it('routes "save a Gmail draft" to gmail', async () => {
    const registry = registryWith(
      fakeTool('gmail_create_draft', 'gmail'),
      new OpenAppTool()
    )
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["gmail"]}'
    client.workerReplies = [
      {
        calls: [
          { name: 'gmail_create_draft', arguments: { to: 'sam@example.com' } }
        ],
        content: null
      }
    ]
    const planner = new GroqPlanner(registry, client)

    await planner.plan('save a Gmail draft')

    expect(client.workerRecords[0].specs.map((spec) => spec.name)).toEqual([
      'gmail_create_draft'
    ])
  })

  it('offers edit_text for a selected-text edit in writing', async () => {
    const registry = registryWith(new EditTextTool(), new OpenAppTool())
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["writing"]}'
    client.workerReplies = [
      {
        calls: [{ name: 'edit_text', arguments: { new_text: 'Formal hi.' } }],
        content: null
      }
    ]
    const planner = new GroqPlanner(registry, client)

    const directive = await planner.plan('make this more formal', {
      selectedText: 'hey',
      targetEditable: true
    })

    expect(client.workerRecords[0].specs.map((spec) => spec.name)).toEqual([
      'edit_text'
    ])
    expect(directive).toEqual({
      kind: 'tool',
      call: { name: 'edit_text', arguments: { new_text: 'Formal hi.' } }
    })
  })

  it('gives the router the previous action for a follow-up and offers Gmail to call 2', async () => {
    const registry = registryWith(
      fakeTool('gmail_reply_email', 'gmail'),
      new OpenAppTool()
    )
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["gmail"]}'
    client.workerReplies = [
      {
        calls: [
          { name: 'gmail_reply_email', arguments: { query: 'Sam' } }
        ],
        content: null
      }
    ]
    const history: ChatTurn[] = [
      { role: 'user', content: 'email Sam about lunch' },
      {
        role: 'assistant',
        content: 'I sent your reply to Sam.\nAnything else?'
      }
    ]
    const planner = new GroqPlanner(registry, client, () => history)

    await planner.plan('reply to her')

    const router = client.routerRecords[0]
    expect(router.prompt).toContain('previous action: I sent your reply to Sam.')
    expect(router.prompt).not.toContain('Anything else?')
    expect(client.workerRecords[0].specs.map((spec) => spec.name)).toEqual([
      'gmail_reply_email'
    ])
  })

  it('asks one short question when the router names a category that is not available', async () => {
    const registry = registryWith(new OpenAppTool())
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["gmail"]}'
    const planner = new GroqPlanner(registry, client)

    const directive = await planner.plan('send an email')

    expect(directive.kind).toBe('answer')
    expect(directive.kind === 'answer' ? directive.message : '').toContain(
      'say that again'
    )
    expect(client.routerRecords[0].prompt).not.toContain('gmail —')
    expect(client.workerCalls).toBe(0)
  })

  it('asks one short question when the router is unclear, and never calls the worker', async () => {
    const registry = registryWith(new OpenAppTool())
    const client = new TwoCallClient()
    client.routeReply = '{"categories":[],"status":"unclear"}'
    const planner = new GroqPlanner(registry, client)

    const directive = await planner.plan('do the thing')

    expect(directive.kind).toBe('answer')
    expect(directive.kind === 'answer' ? directive.message : '').toContain(
      'say that again'
    )
    expect(client.workerCalls).toBe(0)
  })

  it('ignores a tool call that was not offered in call 2', async () => {
    const registry = registryWith(
      new WebSearchTool(),
      fakeTool('slack_send_message', 'slack')
    )
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["information"]}'
    client.workerReplies = [
      {
        calls: [
          { name: 'slack_send_message', arguments: { text: 'hello' } }
        ],
        content: null
      }
    ]
    const planner = new GroqPlanner(registry, client)

    const directive = await planner.plan('look something up')

    expect(directive).toEqual({
      kind: 'none',
      message: "I couldn't find a tool for that."
    })
  })

  it('asks instead of executing a tool call missing a required argument', async () => {
    const tool = fakeTool('needs_arg', 'apps')
    tool.spec.parameters = {
      type: 'object',
      properties: { value: { type: 'string' } },
      required: ['value']
    }
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["apps"]}'
    client.workerReplies = [
      { calls: [{ name: 'needs_arg', arguments: {} }], content: null }
    ]
    const planner = new GroqPlanner(registryWith(tool), client)

    const directive = await planner.plan('do the thing')

    expect(directive).toEqual({
      kind: 'answer',
      message: 'I need one more detail to do that — could you say it again?'
    })
  })

  it('does not trust a fabricated success on an action route', async () => {
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["slack"]}'
    client.workerReplies = [
      {
        calls: [],
        content: "I've sent the message to #general."
      }
    ]
    const planner = new GroqPlanner(
      registryWith(fakeTool('slack_send_message', 'slack')),
      client
    )

    const directive = await planner.plan('send a slack message')

    expect(directive).toEqual({
      kind: 'none',
      message: "I couldn't complete that. Please try again."
    })
  })

  it('keeps a clarifying question on an action route', async () => {
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["slack"]}'
    client.workerReplies = [
      { calls: [], content: 'What should the message say?' }
    ]
    const planner = new GroqPlanner(
      registryWith(fakeTool('slack_send_message', 'slack')),
      client
    )

    const directive = await planner.plan('send a slack message')

    expect(directive).toEqual({
      kind: 'answer',
      message: 'What should the message say?'
    })
    expect(client.workerCalls).toBe(1)
    expect(client.workerRecords[0].requireTool).toBe(false)
  })

  it('retries once with requireTool when a slack route emits plain-text Approval needed.', async () => {
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["slack"]}'
    client.workerReplies = [
      {
        calls: [],
        content: 'Send "faizjamadar18@gmail.com" to Vaibhav? Approval needed.'
      },
      {
        calls: [
          {
            name: 'slack_send_message',
            arguments: { target: 'Vaibhav', text: 'faizjamadar18@gmail.com' }
          }
        ],
        content: null
      }
    ]
    const stages: TurnStage[] = []
    const planner = new GroqPlanner(
      registryWith(fakeTool('slack_send_message', 'slack')),
      client
    )

    const directive = await planner.plan('Vaibhav', {
      onStage: (stage) => stages.push(stage)
    })

    expect(client.workerCalls).toBe(2)
    expect(client.workerRecords[0].requireTool).toBe(false)
    expect(client.workerRecords[1].requireTool).toBe(true)
    expect(client.workerRecords[1].activeNotificationContext ?? '').toMatch(
      /approval needed/i
    )
    expect(stages.some((stage) => stage.kind === 'speech_ready')).toBe(false)
    expect(directive).toEqual({
      kind: 'tool',
      call: {
        name: 'slack_send_message',
        arguments: { target: 'Vaibhav', text: 'faizjamadar18@gmail.com' }
      }
    })
  })

  it('returns an honest fallback when the retry still emits Approval needed. without a tool call', async () => {
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["slack"]}'
    client.workerReplies = [
      { calls: [], content: 'Send "hello" to Vaibhav? Approval needed.' },
      { calls: [], content: 'Send "hello" to Vaibhav? Approval needed.' }
    ]
    const planner = new GroqPlanner(
      registryWith(fakeTool('slack_send_message', 'slack')),
      client
    )

    const directive = await planner.plan('message Vaibhav')

    expect(client.workerCalls).toBe(2)
    expect(client.workerRecords[1].requireTool).toBe(true)
    expect(directive).toEqual({
      kind: 'answer',
      message: "I couldn't prepare that confirmation card. Please try asking again."
    })
    expect(
      directive.kind === 'answer' ? directive.message : ''
    ).not.toMatch(/approval\s+needed/i)
  })

  it('leaves a chat reply mentioning approval needed mid-sentence untouched', async () => {
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["chat"]}'
    client.workerReplies = [
      {
        calls: [],
        content: 'Is approval needed for this expense report?'
      }
    ]
    const planner = new GroqPlanner(registryWith(new OpenAppTool()), client)

    const directive = await planner.plan('expense question')

    expect(client.workerCalls).toBe(1)
    expect(directive).toEqual({
      kind: 'answer',
      message: 'Is approval needed for this expense report?'
    })
  })

  it('does not leak fake Approval needed. text on a chat/no-tools route', async () => {
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["chat"]}'
    client.workerReplies = [
      {
        calls: [],
        content: 'Send "faizjamadar18@gmail.com" to Vaibhav? Approval needed.'
      }
    ]
    const planner = new GroqPlanner(registryWith(new OpenAppTool()), client)

    const directive = await planner.plan('Vaibhav')

    expect(client.workerCalls).toBe(1)
    expect(directive).toEqual({
      kind: 'answer',
      message: "I couldn't prepare that confirmation card. Please try asking again."
    })
    expect(
      directive.kind === 'answer' ? directive.message : ''
    ).not.toMatch(/approval\s+needed/i)
  })

  it('retries an oversized worker request once with a smaller body', async () => {
    const registry = registryWith(new OpenAppTool())
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["apps"]}'
    client.workerReplies = [
      new GroqRequestTooLargeError('too large', { status: 413 }),
      { calls: [], content: 'Opened it.' }
    ]
    const planner = new GroqPlanner(registry, client, () => [
      { role: 'user', content: 'earlier turn' }
    ])

    const directive = await planner.plan('open Slack', {
      images: [{ imageBase64: 'AAAA', mimeType: 'image/png' }]
    })

    expect(directive).toEqual({ kind: 'answer', message: 'Opened it.' })
    expect(client.workerCalls).toBe(2)
    const [first, second] = client.workerRecords
    expect(first.history).toHaveLength(1)
    expect(first.images).toHaveLength(1)
    expect(second.history).toEqual([])
    expect(second.images ?? []).toHaveLength(0)
    expect(JSON.stringify(second)).not.toBe(JSON.stringify(first))
  })

  it('does not retry when an oversized request has nothing left to drop', async () => {
    const registry = registryWith(new OpenAppTool())
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["apps"]}'
    client.workerReplies = [
      new GroqRequestTooLargeError('too large', { status: 413 })
    ]
    const planner = new GroqPlanner(registry, client)

    await expect(planner.plan('open Slack')).rejects.toBeInstanceOf(
      GroqRequestTooLargeError
    )
    expect(client.workerCalls).toBe(1)
  })

  it('skips call 1 when no tools are offered', async () => {
    const client = new TwoCallClient()
    client.workerReplies = [{ calls: [], content: 'Hello.' }]
    const planner = new GroqPlanner(registryWith(), client)

    const directive = await planner.plan('hello there', {
      toggles: { ...DEFAULT_NATIVE_ACTION_TOGGLES, insertText: false }
    })

    expect(directive).toEqual({ kind: 'answer', message: 'Hello.' })
    expect(client.routerRecords).toHaveLength(0)
    expect(client.workerCalls).toBe(1)
    expect(client.workerRecords[0].specs).toEqual([])
  })

  it('keeps working for a client without a router method', async () => {
    const client = new WorkerOnlyClient()
    const planner = new GroqPlanner(registryWith(new OpenAppTool()), client)

    const directive = await planner.plan('open Slack')

    expect(directive).toEqual({ kind: 'answer', message: 'Hello.' })
    expect(client.seen.map((spec) => spec.name)).toContain('open_app')
  })

  it('includes custom dictionary terms and descriptions in the worker context and omits them when empty', async () => {
    const registry = registryWith(new OpenAppTool())
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["chat"]}'
    client.workerReplies = [
      { calls: [], content: 'Got it.' },
      { calls: [], content: 'Got it.' }
    ]
    const planner = new GroqPlanner(registry, client)

    await planner.plan('email Kanuel', {
      dictionary: [
        { text: 'Kanuel', description: 'kay null' },
        { text: 'Kestrel' },
        { text: '   ', description: 'skip me' }
      ]
    })

    expect(client.routerRecords[0].prompt).not.toContain('kay null')
    expect(client.routerRecords[0].prompt).not.toContain('Kestrel')
    expect(client.routerRecords[0].prompt).not.toContain('Custom dictionary')
    const workerContext = client.workerRecords[0].activeNotificationContext ?? ''
    expect(workerContext).toContain('Kanuel')
    expect(workerContext).toContain('kay null')
    expect(workerContext).toContain('Kestrel')
    expect(workerContext).not.toContain('skip me')

    await planner.plan('hello', { dictionary: [] })
    expect(client.workerRecords[1].activeNotificationContext ?? '').not.toContain(
      'Custom dictionary'
    )
  })

  it('logs an estimate of the token cost of each call', async () => {
    const registry = registryWith(
      new OpenAppTool(),
      new TypeTextTool(),
      new WebSearchTool()
    )
    const client = new TwoCallClient()
    client.routeReply = '{"categories":["apps"]}'
    client.workerReplies = [
      { calls: [{ name: 'open_app', arguments: { app: 'Slack' } }], content: null }
    ]
    const planner = new GroqPlanner(registry, client, () => [
      { role: 'user', content: 'previous turn' }
    ])

    await planner.plan('open Slack')

    const router = client.routerRecords[0]
    const worker = client.workerRecords[0]
    const call1Estimate = estimateTokens(
      `${router.system ?? ''}\n${router.prompt}`
    )
    const workerSystemPrompt = buildAssistantSystemPrompt(
      () => new Date(2026, 11, 8, 12, 0, 0),
      null,
      { activeCategories: new Set(['apps']) }
    )
    const call2Estimate =
      estimateTokens(workerSystemPrompt) +
      estimateTokens(JSON.stringify(worker.specs)) +
      estimateTokens(worker.transcript)
    const callsPerTurn = client.records.length

    // Estimates only: ceil(characters / 4), not a tokenizer count.
    console.log(
      [
        '',
        'Token estimates (estimateTokens = ceil(chars / 4)):',
        `  call 1 (router)  ~${call1Estimate} tokens (system + menu + context + request)`,
        `  call 2 (worker)  ~${call2Estimate} tokens (system + chosen specs + request; history and images extra)`,
        `  calls per turn   ${callsPerTurn} (1 router + 1 worker here)`
      ].join('\n')
    )

    expect(call1Estimate).toBeGreaterThan(0)
    expect(call2Estimate).toBeGreaterThan(0)
    expect(callsPerTurn).toBe(2)
  })
})
