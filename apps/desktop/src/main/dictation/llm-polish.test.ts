import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  GroqTranscriptPolisher,
  buildPolishPrompt,
  type DynamicGroqPolishConfig,
  type FetchLike,
  type PolishRequest
} from './llm-polish'
import { clearProviderLatches } from '../language-providers'

afterEach(() => {
  vi.unstubAllEnvs()
  clearProviderLatches()
})

const CASUAL_STRUCTURE = {
  capitalization: 'auto' as const,
  sentenceEndings: 'light' as const,
  exclamation: 'off' as const,
  greeting: 'inline' as const
}

function request(overrides: Partial<PolishRequest> = {}): PolishRequest {
  return { text: 'some dictated text here', contextType: 'other', style: 'light', ...overrides }
}

describe('buildPolishPrompt', () => {
  it('keeps the base rules, style and channel lines', () => {
    const prompt = buildPolishPrompt(request({ style: 'polished', contextType: 'work_chat' }))

    expect(prompt.system).toContain('You are a dictation cleanup engine.')
    expect(prompt.system).toContain('Style: polished.')
    expect(prompt.system).toContain('Channel: work chat')
    expect(prompt.user).toBe('some dictated text here')
  })

  it('lists preferred spellings and spoken forms from the dictionary', () => {
    const prompt = buildPolishPrompt(
      request({
        dictionary: [{ text: 'Kanuel' }, { text: 'Figma', description: 'fig ma' }]
      })
    )

    expect(prompt.system).toContain('Always spell these exactly: Kanuel, Figma')
    expect(prompt.system).toContain('"fig ma" must be written as "Figma"')
  })

  it('describes personal replacements and keeps links intact', () => {
    const prompt = buildPolishPrompt(
      request({
        replacements: [{ title: 'my calendar link', content: 'https://cal.com/me' }]
      })
    )

    expect(prompt.system).toContain(
      'When the speaker says "my calendar link", write "https://cal.com/me" exactly (links and line breaks included).'
    )
  })

  it('adds the formatting preferences from the structure', () => {
    const prompt = buildPolishPrompt(request({ structure: CASUAL_STRUCTURE }))

    expect(prompt.system).toContain(
      'Formatting: capitalization auto; sentence endings light; exclamation off; greeting inline.'
    )
  })

  it('omits the optional sections when there is no data', () => {
    const prompt = buildPolishPrompt(request())

    expect(prompt.system).not.toContain('Always spell these exactly')
    expect(prompt.system).not.toContain('must be written as')
    expect(prompt.system).not.toContain('When the speaker says')
    expect(prompt.system).not.toContain('Formatting:')
  })

  it('caps the number of personal replacements', () => {
    const replacements = Array.from({ length: 60 }, (_, index) => ({
      title: `title ${index}`,
      content: `content ${index}`
    }))

    const prompt = buildPolishPrompt(request({ replacements }))

    expect(prompt.system).toContain('"title 49"')
    expect(prompt.system).not.toContain('"title 50"')
  })
})

describe('GroqTranscriptPolisher', () => {
  it('returns the text without a request when the style is none', async () => {
    const fetchImpl = vi.fn() as unknown as FetchLike
    const polisher = new GroqTranscriptPolisher({ apiKey: 'test-key', fetch: fetchImpl })

    await expect(
      polisher.polish(request({ style: 'none', text: 'leave this exactly alone' }))
    ).resolves.toBe('leave this exactly alone')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('skips the request for dictations shorter than three words', async () => {
    const fetchImpl = vi.fn() as unknown as FetchLike
    const polisher = new GroqTranscriptPolisher({ apiKey: 'test-key', fetch: fetchImpl })

    await expect(polisher.polish(request({ text: 'two words' }))).resolves.toBe('two words')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('sends the prompt and returns the cleaned text', async () => {
    const fetchImpl = vi.fn(async () => {
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Some dictated text here.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }) as unknown as FetchLike
    const polisher = new GroqTranscriptPolisher({ apiKey: 'test-key', fetch: fetchImpl })

    await expect(polisher.polish(request())).resolves.toBe('Some dictated text here.')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('returns the original text when the request fails', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('offline')
    }) as unknown as FetchLike
    const polisher = new GroqTranscriptPolisher({ apiKey: 'test-key', fetch: fetchImpl })

    await expect(polisher.polish(request())).resolves.toBe('some dictated text here')
  })

  it('reads dynamic config on every call, ignores .env GROQ_API_KEY when disconnected, and applies updates without restart', async () => {
    vi.stubEnv('GROQ_API_KEY', 'gsk_env_ignored')
    vi.stubEnv('KESTREL_GROQ_API_KEY', 'gsk_kestrel_env_ignored')

    let config: { apiKey: string; model?: string } | null = null
    const seen: Array<{ auth: string; model: string }> = []
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>
      const body = JSON.parse(String(init.body)) as { model: string }
      seen.push({ auth: headers.Authorization, model: body.model })
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Cleaned by dynamic model.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }) as unknown as FetchLike

    const polisher = new GroqTranscriptPolisher({
      getConfig: () => config,
      fetch: fetchImpl
    })

    expect(polisher.isConfigured()).toBe(false)
    await expect(polisher.polish(request())).resolves.toBe('some dictated text here')
    expect(fetchImpl).not.toHaveBeenCalled()

    config = { apiKey: 'gsk_dynamic_polish', model: 'openai/gpt-oss-120b' }
    expect(polisher.isConfigured()).toBe(true)
    await expect(polisher.polish(request())).resolves.toBe('Cleaned by dynamic model.')
    expect(seen).toEqual([
      { auth: 'Bearer gsk_dynamic_polish', model: 'openai/gpt-oss-120b' }
    ])
  })

  it('treats custom/custom_* providers as configured with baseUrl even without an API key, and requires apiKey for built-in providers', () => {
    let config: DynamicGroqPolishConfig | null = null
    const polisher = new GroqTranscriptPolisher({
      getConfig: () => config,
      fetch: vi.fn() as unknown as FetchLike
    })

    expect(polisher.isConfigured()).toBe(false)

    config = { provider: 'openai', apiKey: '   ', model: 'gpt-5.4-nano' }
    expect(polisher.isConfigured()).toBe(false)

    config = { provider: 'openai', apiKey: 'sk-openai', model: 'gpt-5.4-nano' }
    expect(polisher.isConfigured()).toBe(true)

    config = { provider: 'custom', apiKey: '', model: 'llama3.2', baseUrl: '   ' }
    expect(polisher.isConfigured()).toBe(false)

    config = {
      provider: 'custom',
      apiKey: '',
      model: 'llama3.2',
      baseUrl: 'http://localhost:11434/v1'
    }
    expect(polisher.isConfigured()).toBe(true)

    config = {
      provider: 'custom_1700000000000',
      apiKey: '',
      model: 'qwen2.5',
      baseUrl: 'http://127.0.0.1:8000/v1',
      customApiFormat: 'responses'
    }
    expect(polisher.isConfigured()).toBe(true)
  })

  it.each([
    {
      label: 'openai chat',
      config: { provider: 'openai' as const, apiKey: 'sk-openai', model: 'gpt-5.4-nano' },
      expectedUrl: 'https://api.openai.com/v1/chat/completions',
      expectedAuth: 'Bearer sk-openai',
      responseBody: { choices: [{ message: { content: 'Some dictated text here.' } }] }
    },
    {
      label: 'openai responses (gpt-5.4-pro)',
      config: { provider: 'openai' as const, apiKey: 'sk-openai', model: 'gpt-5.4-pro' },
      expectedUrl: 'https://api.openai.com/v1/responses',
      expectedAuth: 'Bearer sk-openai',
      responseBody: {
        object: 'response',
        status: 'completed',
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'Some dictated text here.' }] }]
      }
    },
    {
      label: 'anthropic',
      config: { provider: 'anthropic' as const, apiKey: 'sk-ant', model: 'claude-haiku-4-5' },
      expectedUrl: 'https://api.anthropic.com/v1/messages',
      expectedHeader: { name: 'X-Api-Key', value: 'sk-ant' },
      responseBody: {
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'Some dictated text here.' }]
      }
    },
    {
      label: 'groq',
      config: { provider: 'groq' as const, apiKey: 'gsk-test', model: 'openai/gpt-oss-20b' },
      expectedUrl: 'https://api.groq.com/openai/v1/chat/completions',
      expectedAuth: 'Bearer gsk-test',
      responseBody: { choices: [{ message: { content: 'Some dictated text here.' } }] }
    },
    {
      label: 'gemini',
      config: { provider: 'gemini' as const, apiKey: 'AIza-test', model: 'gemini-3.8-flash' },
      expectedUrl: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent',
      expectedHeader: { name: 'x-goog-api-key', value: 'AIza-test' },
      responseBody: {
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'Some dictated text here.' }] } }]
      }
    },
    {
      label: 'deepseek',
      config: { provider: 'deepseek' as const, apiKey: 'sk-ds', model: 'deepseek-flash' },
      expectedUrl: 'https://api.deepseek.com/chat/completions',
      expectedAuth: 'Bearer sk-ds',
      responseBody: { choices: [{ message: { content: 'Some dictated text here.' } }] }
    },
    {
      label: 'openrouter',
      config: {
        provider: 'openrouter' as const,
        apiKey: 'sk-or',
        model: 'google/gemini-3.5-flash-lite'
      },
      expectedUrl: 'https://openrouter.ai/api/v1/chat/completions',
      expectedAuth: 'Bearer sk-or',
      responseBody: { choices: [{ message: { content: 'Some dictated text here.' } }] }
    },
    {
      label: 'mistral',
      config: { provider: 'mistral' as const, apiKey: 'sk-mis', model: 'mistral-small-latest' },
      expectedUrl: 'https://api.mistral.ai/v1/chat/completions',
      expectedAuth: 'Bearer sk-mis',
      responseBody: { choices: [{ message: { content: 'Some dictated text here.' } }] }
    },
    {
      label: 'custom completions without API key',
      config: {
        provider: 'custom' as const,
        apiKey: '',
        model: 'llama3.2',
        baseUrl: 'http://localhost:11434/v1',
        customApiFormat: 'completions' as const
      },
      expectedUrl: 'http://localhost:11434/v1/chat/completions',
      expectNoAuthHeader: true,
      responseBody: { choices: [{ message: { content: 'Some dictated text here.' } }] }
    },
    {
      label: 'custom_* responses with optional API key',
      config: {
        provider: 'custom_1700000000001' as const,
        apiKey: 'local-secret',
        model: 'local-reasoner',
        baseUrl: 'http://127.0.0.1:8080/v1',
        customApiFormat: 'responses' as const
      },
      expectedUrl: 'http://127.0.0.1:8080/v1/responses',
      expectedAuth: 'Bearer local-secret',
      responseBody: {
        object: 'response',
        status: 'completed',
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'Some dictated text here.' }] }]
      }
    }
  ])('routes dictation polish through $label', async ({
    config,
    expectedUrl,
    expectedAuth,
    expectedHeader,
    expectNoAuthHeader,
    responseBody
  }) => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = []
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({
        url,
        headers: init.headers as Record<string, string>,
        body: JSON.parse(String(init.body)) as Record<string, unknown>
      })
      return new Response(JSON.stringify(responseBody), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    }) as unknown as FetchLike

    const polisher = new GroqTranscriptPolisher({
      getConfig: () => config,
      fetch: fetchImpl
    })

    expect(polisher.isConfigured()).toBe(true)
    const polished = await polisher.polish(request())

    expect(polished).toBe('Some dictated text here.')
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe(expectedUrl)
    if (config.provider !== 'gemini') {
      expect(calls[0].body.model).toBe(config.model)
    }
    if (expectedAuth) {
      expect(calls[0].headers.Authorization).toBe(expectedAuth)
    }
    if (expectedHeader) {
      expect(calls[0].headers[expectedHeader.name]).toBe(expectedHeader.value)
    }
    if (expectNoAuthHeader) {
      expect(calls[0].headers.Authorization).toBeUndefined()
    }
  })

  it('uses the provider default model when model is omitted and preserves sanitize/fallback rules', async () => {
    let failNext = false
    const seenBodies: Array<Record<string, unknown>> = []
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      seenBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>)
      if (failNext) {
        return new Response(JSON.stringify({ error: { message: 'boom' } }), { status: 500 })
      }
      return new Response(
        JSON.stringify({
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: "Sure, here's the cleaned text:\nSome dictated text here." }]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }) as unknown as FetchLike

    const polisher = new GroqTranscriptPolisher({
      provider: 'anthropic',
      apiKey: 'sk-ant',
      fetch: fetchImpl
    })

    // Preamble reply is rejected by sanitizePolishOutput and falls back to original text.
    await expect(polisher.polish(request())).resolves.toBe('some dictated text here')
    expect(seenBodies[0].model).toBe('claude-haiku-4-5')

    failNext = true
    await expect(polisher.polish(request())).resolves.toBe('some dictated text here')
  })
})
