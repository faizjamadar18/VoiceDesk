import { describe, expect, it, vi } from 'vitest'
import type { AgentMemoryContext } from '../../shared/types'
import {
  buildAssistantMemoryContextBlock,
  buildAssistantSystemPrompt,
  DEFAULT_GROQ_MODEL,
  GROQ_FALLBACK_MODELS,
  GroqClient,
  modelChainFor,
  ProviderLlmClient,
  ResilientLlmClient,
  resilientForConfig
} from './groq'
import { chooseProviderTools, type ProviderRuntimeConfig } from '../language-providers'

const FIXED_CLOCK = () => new Date(2026, 11, 5, 11, 30, 0)

describe('buildAssistantMemoryContextBlock & buildAssistantSystemPrompt', () => {
  it('omits the memory block completely when name and preferencesMd are empty or missing', () => {
    const base = buildAssistantSystemPrompt(FIXED_CLOCK)

    expect(buildAssistantMemoryContextBlock()).toBe('')
    expect(buildAssistantMemoryContextBlock(null)).toBe('')
    expect(
      buildAssistantMemoryContextBlock({
        firstName: '   ',
        lastName: '\n',
        preferencesMd: ' \t\n '
      })
    ).toBe('')

    expect(buildAssistantSystemPrompt(FIXED_CLOCK, null)).toBe(base)
    expect(
      buildAssistantSystemPrompt(FIXED_CLOCK, {
        firstName: '  ',
        lastName: '',
        preferencesMd: '   '
      })
    ).toBe(base)
  })

  it('includes full/given/family name lines when firstName and lastName are provided', () => {
    const block = buildAssistantMemoryContextBlock({
      firstName: '  Ada  ',
      lastName: ' Lovelace ',
      preferencesMd: ''
    })

    expect(block).toContain('User name: Ada Lovelace')
    expect(block).toContain('User given name: Ada')
    expect(block).toContain('User family name: Lovelace')
    expect(block).not.toContain('Agent knowledge:')
    expect(block.toLowerCase()).toContain('without inventing facts')
  })

  it('includes only present name lines when only firstName or only lastName is provided', () => {
    const firstOnly = buildAssistantMemoryContextBlock({
      firstName: 'Ada',
      lastName: '   ',
      preferencesMd: ''
    })
    expect(firstOnly).toContain('User name: Ada')
    expect(firstOnly).toContain('User given name: Ada')
    expect(firstOnly).not.toContain('User family name:')

    const lastOnly = buildAssistantMemoryContextBlock({
      firstName: '',
      lastName: 'Lovelace',
      preferencesMd: ''
    })
    expect(lastOnly).toContain('User name: Lovelace')
    expect(lastOnly).toContain('User family name: Lovelace')
    expect(lastOnly).not.toContain('User given name:')
  })

  it('includes trimmed Agent knowledge and guidance when preferencesMd is non-empty', () => {
    const prompt = buildAssistantSystemPrompt(FIXED_CLOCK, {
      firstName: 'Ada',
      lastName: 'Lovelace',
      preferencesMd: '  ## Preferences\n- Keep answers concise\n- Prefer Gmail  \n'
    })

    expect(prompt).toContain('User name: Ada Lovelace')
    expect(prompt).toContain('User given name: Ada')
    expect(prompt).toContain('User family name: Lovelace')
    expect(prompt).toContain(
      'Agent knowledge:\n## Preferences\n- Keep answers concise\n- Prefer Gmail'
    )
    expect(prompt.toLowerCase()).toContain('without inventing facts')
  })

  it('emits provider routing rules only for active categories', () => {
    const all = buildAssistantSystemPrompt(FIXED_CLOCK, null)
    const gmailOnly = buildAssistantSystemPrompt(FIXED_CLOCK, null, {
      activeCategories: new Set(['gmail'])
    })

    expect(gmailOnly).toContain('For email use only these tools')
    expect(gmailOnly).not.toContain('notion_read_page')
    expect(gmailOnly).not.toContain('slack_send_message')

    // All categories active: every block appears exactly once, as before.
    expect(all.split('For email use only these tools')).toHaveLength(2)
    expect(all.split('notion_create_page')).toHaveLength(2)
    expect(all.split('slack_send_message')).toHaveLength(2)
  })
})

describe('Groq 400 handling', () => {
  const openAppSpec = {
    name: 'open_app',
    description: 'Open an installed application.',
    parameters: { type: 'object', properties: { app: { type: 'string' } } },
    risk: 'write',
    requiresConfirmation: false
  }
  const brokenSpec = {
    ...openAppSpec,
    name: 'broken_tool'
  }

  it('retries the same tools when Groq fails to generate a valid tool call', async () => {
    const sentToolNames: string[][] = []
    let attempt = 0
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as {
        tools?: Array<{ function: { name: string } }>
      }
      sentToolNames.push((body.tools ?? []).map((tool) => tool.function.name))
      attempt += 1
      if (attempt === 1) {
        return new Response(
          JSON.stringify({
            error: {
              message: 'Failed to call a function. See the failed_generation field.',
              code: 'tool_use_failed'
            }
          }),
          { status: 400 }
        )
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: { name: 'open_app', arguments: '{"app":"Notepad"}' }
                  }
                ]
              }
            }
          ]
        }),
        { status: 200 }
      )
    })

    const client = new GroqClient('gsk_test', {
      fetch: fetchMock as unknown as typeof fetch,
      clock: FIXED_CLOCK
    })
    const reply = await client.choose('Open Notepad', [openAppSpec])

    expect(attempt).toBe(2)
    expect(sentToolNames).toEqual([['open_app'], ['open_app']])
    expect(reply.calls[0]?.name).toBe('open_app')
  })

  it('still drops a tool named in a real schema rejection', async () => {
    const sentToolNames: string[][] = []
    let attempt = 0
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as {
        tools?: Array<{ function: { name: string } }>
      }
      sentToolNames.push((body.tools ?? []).map((tool) => tool.function.name))
      attempt += 1
      if (attempt === 1) {
        return new Response(
          JSON.stringify({
            error: {
              message: "Invalid schema for function 'broken_tool': parameters is not valid.",
              code: 'invalid_request_error'
            }
          }),
          { status: 400 }
        )
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Done.' } }] }),
        { status: 200 }
      )
    })

    const client = new GroqClient('gsk_test', {
      fetch: fetchMock as unknown as typeof fetch,
      clock: FIXED_CLOCK
    })
    await client.choose('Do something', [openAppSpec, brokenSpec])

    expect(attempt).toBe(2)
    expect(sentToolNames[0]).toEqual(['open_app', 'broken_tool'])
    expect(sentToolNames[1]).toEqual(['open_app'])
  })
})

describe('Dynamic memory injection in LLM clients', () => {
  it('GroqClient preserves backward compatibility and dynamically reads getMemoryContext on every request', async () => {
    const systemMessages: string[] = []
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as {
        messages: Array<{ role: string; content: string }>
      }
      systemMessages.push(body.messages.find((m) => m.role === 'system')?.content ?? '')
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Done.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })

    // Backward-compatible constructor without getMemoryContext omits memory block
    const plainClient = new GroqClient('gsk_test', {
      fetch: fetchMock as unknown as typeof fetch,
      clock: FIXED_CLOCK
    })
    await plainClient.choose('hello', [])
    // With no specs offered, the worker prompt is chat-only: no provider blocks.
    const chatPrompt = buildAssistantSystemPrompt(FIXED_CLOCK, null, {
      activeCategories: new Set()
    })
    expect(systemMessages[0]).toBe(chatPrompt)

    // Dynamic getMemoryContext updates between calls without rebuilding client
    let memory: AgentMemoryContext | null = {
      firstName: 'Grace',
      lastName: 'Hopper',
      preferencesMd: '## Preferences\n- Reply briefly'
    }
    const memoryClient = new GroqClient('gsk_test', {
      fetch: fetchMock as unknown as typeof fetch,
      clock: FIXED_CLOCK,
      getMemoryContext: () => memory
    })

    await memoryClient.choose('hello', [])
    expect(systemMessages[1]).toContain('User name: Grace Hopper')
    expect(systemMessages[1]).toContain('Agent knowledge:\n## Preferences\n- Reply briefly')

    memory = {
      firstName: 'Linus',
      lastName: '',
      preferencesMd: '## About\n- Uses Linux'
    }
    await memoryClient.choose('hello again', [])
    expect(systemMessages[2]).toContain('User name: Linus')
    expect(systemMessages[2]).not.toContain('Grace Hopper')
    expect(systemMessages[2]).toContain('Agent knowledge:\n## About\n- Uses Linux')

    memory = null
    await memoryClient.choose('cleared', [])
    expect(systemMessages[3]).toBe(chatPrompt)
  })

  it('ProviderLlmClient dynamically injects memory for both plain completion and tool-choice calls', async () => {
    const systemPrompts: string[] = []
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as {
        messages: Array<{ role: string; content: string }>
      }
      systemPrompts.push(body.messages.find((m) => m.role === 'system')?.content ?? '')
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Provider reply.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })

    let memory: AgentMemoryContext | null = {
      firstName: 'Ada',
      lastName: 'Lovelace',
      preferencesMd: '## Goals\n- Ship Wave 2A'
    }
    const client = new ProviderLlmClient(
      {
        provider: 'openai',
        apiKey: 'sk-test',
        model: 'gpt-5.4-nano'
      },
      {
        fetch: fetchMock as unknown as typeof fetch,
        clock: FIXED_CLOCK,
        getMemoryContext: () => memory
      }
    )

    // Plain completion path (specs = [], history = [])
    await client.choose('say hi', [])
    expect(systemPrompts[0]).toContain('User name: Ada Lovelace')
    expect(systemPrompts[0]).toContain('Agent knowledge:\n## Goals\n- Ship Wave 2A')

    // Tool-choice path with updated memory
    memory = {
      firstName: 'Ada',
      lastName: 'Lovelace',
      preferencesMd: '## Preferences\n- Prefer Slack over email'
    }
    await client.choose('send message', [
      {
        name: 'open_app',
        description: 'Open app',
        parameters: { type: 'object', properties: {}, required: [] },
        risk: 'read',
        requiresConfirmation: false
      }
    ])
    expect(systemPrompts[1]).toContain('Agent knowledge:\n## Preferences\n- Prefer Slack over email')
    expect(systemPrompts[1]).not.toContain('Ship Wave 2A')
  })

  it('ResilientLlmClient and resilientForConfig forward and dynamically read getMemoryContext', async () => {
    const systemPrompts: string[] = []
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as {
        messages: Array<{ role: string; content: string }>
      }
      systemPrompts.push(body.messages.find((m) => m.role === 'system')?.content ?? '')
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Ok.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })

    let memory: AgentMemoryContext | null = {
      firstName: 'Alan',
      lastName: 'Turing',
      preferencesMd: '## About\n- Mathematician'
    }

    const directResilient = new ResilientLlmClient(
      [new GroqClient('gsk_test', { fetch: fetchMock as unknown as typeof fetch, clock: FIXED_CLOCK })],
      { getMemoryContext: () => memory }
    )
    await directResilient.choose('turn 1', [])
    expect(systemPrompts[0]).toContain('User name: Alan Turing')
    expect(systemPrompts[0]).toContain('Agent knowledge:\n## About\n- Mathematician')

    memory = {
      firstName: 'Alan',
      lastName: 'Turing',
      preferencesMd: '## About\n- Computer Scientist'
    }
    const configGroq = resilientForConfig({
      provider: 'groq',
      apiKey: 'gsk_test',
      fetch: fetchMock as unknown as typeof fetch,
      promptClock: FIXED_CLOCK,
      getMemoryContext: () => memory
    })
    await configGroq.choose('turn 2', [])
    expect(systemPrompts[1]).toContain('Agent knowledge:\n## About\n- Computer Scientist')

    const configOpenAi = resilientForConfig({
      provider: 'openai',
      apiKey: 'sk-test',
      model: 'gpt-5.4-nano',
      fetch: fetchMock as unknown as typeof fetch,
      promptClock: FIXED_CLOCK,
      getMemoryContext: () => memory
    })
    await configOpenAi.choose('turn 3', [])
    expect(systemPrompts[2]).toContain('User name: Alan Turing')
    expect(systemPrompts[2]).toContain('Agent knowledge:\n## About\n- Computer Scientist')
  })
})

describe('Groq default model and fallback chain', () => {
  it('uses qwen/qwen3.8-27b as DEFAULT_GROQ_MODEL and falls back to GPT-OSS models in text mode', async () => {
    expect(DEFAULT_GROQ_MODEL).toBe('qwen/qwen3.8-27b')
    expect(GROQ_FALLBACK_MODELS).toEqual(['openai/gpt-oss-120b', 'openai/gpt-oss-20b'])
    expect(modelChainFor('')).toEqual([
      'qwen/qwen3.8-27b',
      'openai/gpt-oss-120b',
      'openai/gpt-oss-20b'
    ])

    const attemptedModels: string[] = []
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { model: string }
      attemptedModels.push(body.model)
      if (body.model === 'qwen/qwen3.8-27b') {
        return new Response(
          JSON.stringify({ error: { message: 'Rate limit exceeded' } }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        )
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Fallback worked.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })

    const client = resilientForConfig(
      {
        provider: 'groq',
        apiKey: 'gsk_test',
        fetch: fetchMock as unknown as typeof fetch,
        promptClock: FIXED_CLOCK
      },
      { backoff: 0 }
    )
    expect(client.models).toEqual([
      'qwen/qwen3.8-27b',
      'openai/gpt-oss-120b',
      'openai/gpt-oss-20b'
    ])

    const reply = await client.choose('say hello', [])
    expect(reply.content).toBe('Fallback worked.')
    expect(attemptedModels).toEqual(['qwen/qwen3.8-27b', 'openai/gpt-oss-120b'])
  })
})

describe('Timezone, local time, and active notification context injection', () => {
  it('includes Timezone and Local time in buildAssistantSystemPrompt and injects activeNotificationContext only when non-empty', () => {
    const promptUtc = buildAssistantSystemPrompt(FIXED_CLOCK, null, {
      timezone: 'UTC'
    })
    expect(promptUtc).toContain('Timezone: UTC')
    expect(promptUtc).toContain('Local time:')
    expect(promptUtc).toContain('UTC')
    expect(promptUtc).not.toContain('ACTIVE NOTIFICATION CARD:')

    const promptLa = buildAssistantSystemPrompt(FIXED_CLOCK, null, {
      timezone: 'America/Los_Angeles',
      activeNotificationContext:
        'ACTIVE NOTIFICATION CARD: A VoiceOS notification is on the user\'s screen right now, shown just now: Reminder — "Call mom".'
    })
    expect(promptLa).toContain('Timezone: America/Los_Angeles')
    expect(promptLa).toContain('Local time:')
    expect(promptLa).toContain(
      'ACTIVE NOTIFICATION CARD: A VoiceOS notification is on the user\'s screen right now, shown just now: Reminder — "Call mom".'
    )

    const omittedBlank = buildAssistantSystemPrompt(FIXED_CLOCK, null, {
      timezone: 'UTC',
      activeNotificationContext: '   '
    })
    expect(omittedBlank).toBe(promptUtc)
  })

  it('dynamically reads getTimezone and getActiveNotificationContext per turn across GroqClient, ProviderLlmClient, and ResilientLlmClient', async () => {
    const systemPrompts: string[] = []
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as {
        messages: Array<{ role: string; content: string }>
      }
      systemPrompts.push(body.messages.find((m) => m.role === 'system')?.content ?? '')
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Done.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })

    let currentTz = 'America/New_York'
    let activeCard: string | null =
      'ACTIVE NOTIFICATION CARD: Reminder — "Standup" is on the user\'s screen right now.'

    const groqClient = new GroqClient('gsk_test', {
      fetch: fetchMock as unknown as typeof fetch,
      clock: FIXED_CLOCK,
      getTimezone: () => currentTz,
      getActiveNotificationContext: () => activeCard
    })
    await groqClient.choose('snooze it', [])
    expect(systemPrompts[0]).toContain('Timezone: America/New_York')
    expect(systemPrompts[0]).toContain('ACTIVE NOTIFICATION CARD: Reminder — "Standup"')

    activeCard = null
    currentTz = 'Europe/London'
    await groqClient.choose('hello', [])
    expect(systemPrompts[1]).toContain('Timezone: Europe/London')
    expect(systemPrompts[1]).not.toContain('ACTIVE NOTIFICATION CARD:')

    // Explicit per-turn activeNotificationContext overrides when provided to choose()
    await groqClient.choose(
      'dismiss it',
      [],
      [],
      null,
      'ACTIVE NOTIFICATION CARD: Reminder — "Per-turn card"'
    )
    expect(systemPrompts[2]).toContain('ACTIVE NOTIFICATION CARD: Reminder — "Per-turn card"')

    // ProviderLlmClient + resilientForConfig dynamic forwarding
    activeCard = 'ACTIVE NOTIFICATION CARD: Reminder — "Pay rent"'
    const providerClient = new ProviderLlmClient(
      { provider: 'openai', apiKey: 'sk-test', model: 'gpt-5.4-nano' },
      {
        fetch: fetchMock as unknown as typeof fetch,
        clock: FIXED_CLOCK,
        getTimezone: () => 'Asia/Tokyo',
        getActiveNotificationContext: () => activeCard
      }
    )
    await providerClient.choose('dismiss it', [])
    expect(systemPrompts[3]).toContain('Timezone: Asia/Tokyo')
    expect(systemPrompts[3]).toContain('ACTIVE NOTIFICATION CARD: Reminder — "Pay rent"')

    const resilientClient = resilientForConfig({
      provider: 'groq',
      apiKey: 'gsk_test',
      fetch: fetchMock as unknown as typeof fetch,
      promptClock: FIXED_CLOCK,
      getTimezone: () => currentTz,
      getActiveNotificationContext: () => activeCard
    })
    activeCard = null
    await resilientClient.choose('next turn', [])
    expect(systemPrompts[4]).toContain('Timezone: Europe/London')
    expect(systemPrompts[4]).not.toContain('ACTIVE NOTIFICATION CARD:')
  })
})

function sseResponse(events: string[]): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of events) {
        controller.enqueue(encoder.encode(event))
      }
      controller.close()
    }
  })
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }
  })
}

describe('LLM SSE text streaming', () => {
  it('streams incremental text deltas through GroqClient, ProviderLlmClient, and ResilientLlmClient and falls back cleanly on JSON', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { stream?: boolean }
      if (fetchMock.mock.calls.length === 1) {
        expect(body.stream).toBe(true)
        return sseResponse([
          'data: {"choices":[{"delta":{"content":"⟦VOICE⟧ Short line."}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"\\nLIVE_RESPONSE: Full details."},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n'
        ])
      }
      if (fetchMock.mock.calls.length === 2) {
        expect(body.stream).toBe(true)
        return sseResponse([
          'data: {"choices":[{"delta":{"content":"One "}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"two"},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n'
        ])
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Non-streaming fallback.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })

    const groqClient = new GroqClient('gsk_test', {
      fetch: fetchMock as unknown as typeof fetch,
      clock: FIXED_CLOCK
    })
    const groqDeltas: string[] = []
    const groqReply = await groqClient.choose(
      'hello',
      [],
      [],
      null,
      null,
      null,
      false,
      (delta) => groqDeltas.push(delta)
    )
    expect(groqDeltas).toEqual(['⟦VOICE⟧ Short line.', '\nLIVE_RESPONSE: Full details.'])
    expect(groqReply.content).toBe('⟦VOICE⟧ Short line.\nLIVE_RESPONSE: Full details.')

    const resilientClient = resilientForConfig({
      provider: 'openai',
      apiKey: 'sk-test',
      model: 'gpt-4o',
      fetch: fetchMock as unknown as typeof fetch,
      promptClock: FIXED_CLOCK
    })
    const providerDeltas: string[] = []
    const providerReply = await resilientClient.choose(
      'count',
      [],
      [],
      null,
      null,
      null,
      false,
      (delta) => providerDeltas.push(delta)
    )
    expect(providerDeltas).toEqual(['One ', 'two'])
    expect(providerReply.content).toBe('One two')

    const fallbackDeltas: string[] = []
    const fallbackReply = await groqClient.choose(
      'fallback',
      [],
      [],
      null,
      null,
      null,
      false,
      (delta) => fallbackDeltas.push(delta)
    )
    expect(fallbackReply.content).toBe('Non-streaming fallback.')
    expect(fallbackDeltas).toEqual(['Non-streaming fallback.'])
  })

  it('assembles streamed OpenAI native tool calls without breaking tool invocation', async () => {
    const fetchMock = vi.fn(async () =>
      sseResponse([
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"gmail_read","arguments":"{\\"qu"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"ery\\":\\"inbox\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
        'data: [DONE]\n\n'
      ])
    )

    const client = new ProviderLlmClient(
      { provider: 'openai', apiKey: 'sk-test', model: 'gpt-4o' },
      { fetch: fetchMock as unknown as typeof fetch, clock: FIXED_CLOCK }
    )
    const deltas: string[] = []
    const reply = await client.choose(
      'check email',
      [
        {
          name: 'gmail_read',
          description: 'Read email',
          parameters: { type: 'object', properties: { query: { type: 'string' } } },
          risk: 'read',
          requiresConfirmation: false
        }
      ],
      [],
      null,
      null,
      null,
      false,
      (delta) => deltas.push(delta)
    )

    expect(deltas).toEqual([])
    expect(reply.calls).toEqual([{ name: 'gmail_read', arguments: { query: 'inbox' } }])
  })
})

describe('requireTool forwarding across providers', () => {
  const sampleTool = {
    name: 'slack_send_message',
    description: 'Send a Slack message',
    parameters: { type: 'object', properties: { text: { type: 'string' } } },
    risk: 'write' as const,
    requiresConfirmation: true
  }

  function okResponseFor(provider: ProviderRuntimeConfig['provider'], format?: string): Response {
    if (provider === 'anthropic') {
      return new Response(
        JSON.stringify({
          content: [{ type: 'text', text: 'ok' }],
          stop_reason: 'end_turn'
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }
    if (provider === 'gemini') {
      return new Response(
        JSON.stringify({
          candidates: [
            { finishReason: 'STOP', content: { parts: [{ text: 'ok' }] } }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }
    if (format === 'responses') {
      return new Response(
        JSON.stringify({
          output: [
            {
              type: 'message',
              content: [{ type: 'output_text', text: 'ok' }]
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }
    return new Response(
      JSON.stringify({ choices: [{ message: { content: 'ok' } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  }

  it.each<{
    label: string
    config: ProviderRuntimeConfig
    expectedRequired: unknown
    expectedDefault: unknown
    key: 'tool_choice' | 'toolConfig'
  }>([
    {
      label: 'openai chat',
      config: { provider: 'openai', apiKey: 'sk-test', model: 'gpt-4o' },
      key: 'tool_choice',
      expectedRequired: 'required',
      expectedDefault: 'auto'
    },
    {
      label: 'openai responses',
      config: { provider: 'openai', apiKey: 'sk-test', model: 'gpt-5.4-pro' },
      key: 'tool_choice',
      expectedRequired: 'required',
      expectedDefault: 'auto'
    },
    {
      label: 'groq',
      config: { provider: 'groq', apiKey: 'gsk-test', model: 'qwen/qwen3.8-27b' },
      key: 'tool_choice',
      expectedRequired: 'required',
      expectedDefault: 'auto'
    },
    {
      label: 'deepseek',
      config: { provider: 'deepseek', apiKey: 'ds-test', model: 'deepseek-chat' },
      key: 'tool_choice',
      expectedRequired: 'required',
      expectedDefault: 'auto'
    },
    {
      label: 'openrouter',
      config: { provider: 'openrouter', apiKey: 'or-test', model: 'openai/gpt-4o-mini' },
      key: 'tool_choice',
      expectedRequired: 'required',
      expectedDefault: 'auto'
    },
    {
      label: 'custom completions',
      config: {
        provider: 'custom',
        apiKey: 'c-test',
        model: 'my-model',
        baseUrl: 'https://example.com/v1',
        customApiFormat: 'completions'
      },
      key: 'tool_choice',
      expectedRequired: 'required',
      expectedDefault: 'auto'
    },
    {
      label: 'custom responses',
      config: {
        provider: 'custom',
        apiKey: 'c-test',
        model: 'my-model',
        baseUrl: 'https://example.com/v1',
        customApiFormat: 'responses'
      },
      key: 'tool_choice',
      expectedRequired: 'required',
      expectedDefault: 'auto'
    },
    {
      label: 'mistral',
      config: { provider: 'mistral', apiKey: 'm-test', model: 'mistral-large-latest' },
      key: 'tool_choice',
      expectedRequired: 'any',
      expectedDefault: 'auto'
    },
    {
      label: 'sarvam stays auto on v1 endpoint',
      config: { provider: 'sarvam', apiKey: 'sv-test', model: 'sarvam-105b' },
      key: 'tool_choice',
      expectedRequired: 'auto',
      expectedDefault: 'auto'
    },
    {
      label: 'anthropic',
      config: { provider: 'anthropic', apiKey: 'ant-test', model: 'claude-3-5-sonnet-latest' },
      key: 'tool_choice',
      expectedRequired: { type: 'any' },
      expectedDefault: undefined
    },
    {
      label: 'gemini',
      config: { provider: 'gemini', apiKey: 'gm-test', model: 'gemini-2.5-flash' },
      key: 'toolConfig',
      expectedRequired: { functionCallingConfig: { mode: 'ANY' } },
      expectedDefault: undefined
    }
  ])('maps requireTool for $label', async ({ config, key, expectedRequired, expectedDefault }) => {
    const bodies: Array<Record<string, unknown>> = []
    const format =
      config.customApiFormat === 'responses' || config.model === 'gpt-5.4-pro'
        ? 'responses'
        : 'completions'
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>)
      return okResponseFor(config.provider, format)
    })

    const client = new ProviderLlmClient(config, {
      fetch: fetchMock as unknown as typeof fetch,
      clock: FIXED_CLOCK
    })
    await client.choose('Vaibhav', [sampleTool], [], null, null, null, true)
    await client.choose('Vaibhav', [sampleTool], [], null, null, null, false)
    await chooseProviderTools(
      config,
      {
        systemPrompt: 'sys',
        userPrompt: 'Vaibhav',
        tools: [
          {
            name: sampleTool.name,
            description: sampleTool.description,
            parameters: sampleTool.parameters
          }
        ]
      },
      fetchMock as unknown as typeof fetch
    )

    expect(bodies[0][key]).toEqual(expectedRequired)
    expect(bodies[1][key]).toEqual(expectedDefault)
    expect(bodies[2][key]).toEqual(expectedDefault)
  })
})
