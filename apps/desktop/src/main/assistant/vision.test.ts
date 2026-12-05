import { describe, expect, it, vi } from 'vitest'
import type { AgentMemoryContext } from '../../shared/types'
import {
  buildVisionSystemPrompt,
  GroqVisionClient,
  ProviderVisionClient
} from './vision'

const PNG_BASE64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a
]).toString('base64')

describe('vision memory context injection', () => {
  it('omits memory block when memoryContext is missing or empty and appends it when non-empty', () => {
    const base = buildVisionSystemPrompt()
    expect(buildVisionSystemPrompt(null)).toBe(base)
    expect(
      buildVisionSystemPrompt({
        firstName: '  ',
        lastName: '',
        preferencesMd: '   '
      })
    ).toBe(base)

    const withMemory = buildVisionSystemPrompt({
      firstName: 'Ada',
      lastName: 'Lovelace',
      preferencesMd: '## Preferences\n- Explain errors briefly'
    })
    expect(withMemory).toContain(base)
    expect(withMemory).toContain('User name: Ada Lovelace')
    expect(withMemory).toContain('User given name: Ada')
    expect(withMemory).toContain('User family name: Lovelace')
    expect(withMemory).toContain('Agent knowledge:\n## Preferences\n- Explain errors briefly')
  })

  it('GroqVisionClient and ProviderVisionClient read getMemoryContext dynamically on each answer call', async () => {
    const systemPrompts: string[] = []
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as {
        messages: Array<{ role: string; content: string }>
      }
      systemPrompts.push(body.messages.find((m) => m.role === 'system')?.content ?? '')
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Looks clear.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })

    let memory: AgentMemoryContext | null = {
      firstName: 'Grace',
      lastName: 'Hopper',
      preferencesMd: '## About\n- Systems engineer'
    }

    const groqVision = new GroqVisionClient('gsk_test', {
      fetch: fetchMock as unknown as typeof fetch,
      getMemoryContext: () => memory
    })
    await groqVision.answer({
      question: 'what is this?',
      imageBase64: PNG_BASE64,
      mimeType: 'image/png',
      marked: false
    })
    expect(systemPrompts[0]).toContain('User name: Grace Hopper')
    expect(systemPrompts[0]).toContain('Agent knowledge:\n## About\n- Systems engineer')

    memory = {
      firstName: 'Grace',
      lastName: '',
      preferencesMd: '## Preferences\n- Be direct'
    }
    const providerVision = new ProviderVisionClient(
      {
        provider: 'openai',
        apiKey: 'sk-test',
        model: 'gpt-5.4-nano'
      },
      {
        fetch: fetchMock as unknown as typeof fetch,
        getMemoryContext: () => memory
      }
    )
    await providerVision.answer({
      question: 'what is this?',
      imageBase64: PNG_BASE64,
      mimeType: 'image/png',
      marked: true
    })
    expect(systemPrompts[1]).toContain('User name: Grace')
    expect(systemPrompts[1]).toContain('Agent knowledge:\n## Preferences\n- Be direct')
  })
})
