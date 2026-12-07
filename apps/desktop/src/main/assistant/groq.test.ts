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
    expect(systemMessages[0]).toBe(buildAssistantSystemPrompt(FIXED_CLOCK))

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
    expect(systemMessages[3]).toBe(buildAssistantSystemPrompt(FIXED_CLOCK))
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
