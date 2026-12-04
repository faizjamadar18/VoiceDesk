import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getCatalogModelsForProvider,
  getDefaultLanguageModel,
  getLanguageProviderDisplayName,
  isBuiltInLanguageProviderId,
  isLanguageModelProviderId
} from '../shared/types'
import {
  chooseProviderTools,
  clearOpenRouterModelsCache,
  clearProviderLatches,
  completeProviderText,
  completeProviderVision,
  detectCustomAPIFormat,
  fetchOpenRouterModels,
  formatProviderConnectionError,
  getGeminiTemperature,
  getGeminiThinkingConfig,
  getOpenAIReasoningEffort,
  getOpenRouterModelMetadata,
  isImageRejectionError,
  isOpenAIResponsesOnly,
  modelAcceptsImages,
  normalizeSarvamMessages,
  openAISupportsTemperature,
  ProviderVisionUnsupportedError,
  sanitizeGeminiSchema,
  sarvamOutputFit,
  shouldRetryWithoutImages,
  testProviderConnection,
  type FetchLike,
  type ProviderRuntimeConfig
} from './language-providers'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

function textResponse(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/plain' }
  })
}

beforeEach(() => {
  clearOpenRouterModelsCache()
  clearProviderLatches()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('OpenAI wire protocol & reasoning rules', () => {
  it('computes Vowen reasoning_effort, temperature support, and responses-only routing', () => {
    expect(isOpenAIResponsesOnly('gpt-5.4-nano')).toBe(false)
    expect(isOpenAIResponsesOnly('gpt-5.4-pro')).toBe(true)
    expect(isOpenAIResponsesOnly('gpt-5.5-pro')).toBe(true)
    expect(isOpenAIResponsesOnly('gpt-6-astra')).toBe(false)

    expect(getOpenAIReasoningEffort('gpt-5.4-nano')).toBe('none')
    expect(getOpenAIReasoningEffort('gpt-5.1')).toBe('minimal')
    expect(getOpenAIReasoningEffort('gpt-5-pro')).toBe('high')
    expect(getOpenAIReasoningEffort('gpt-5.4-pro')).toBe('medium')
    expect(getOpenAIReasoningEffort('gpt-6-luna')).toBe('none')
    expect(getOpenAIReasoningEffort('gpt-6-astra')).toBe('low')
    expect(getOpenAIReasoningEffort('o3-mini')).toBe('low')
    expect(getOpenAIReasoningEffort('gpt-4o-mini')).toBeNull()

    expect(openAISupportsTemperature('gpt-5.4-nano')).toBe(true)
    expect(openAISupportsTemperature('gpt-6-luna')).toBe(true)
    expect(openAISupportsTemperature('gpt-6-astra')).toBe(false)
  })

  it('connects to OpenAI Chat Completions with exact headers, max_completion_tokens, reasoning_effort, and prompt_cache_key', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, init })
      return jsonResponse({ choices: [{ message: { content: 'OK' } }] })
    }

    const result = await testProviderConnection(
      { provider: 'openai', apiKey: 'sk-openai-123', model: 'gpt-5.4-nano' },
      fetchImpl
    )

    expect(result).toEqual({ response: 'OK' })
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://api.openai.com/v1/chat/completions')
    const headers = calls[0].init.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer sk-openai-123')
    const body = JSON.parse(String(calls[0].init.body)) as Record<string, unknown>
    expect(body).toMatchObject({
      model: 'gpt-5.4-nano',
      max_completion_tokens: 10,
      temperature: 0.7,
      reasoning_effort: 'none',
      prompt_cache_key: 'vowen-transcription-enhancer'
    })
  })

  it('omits temperature for gpt-6-astra on OpenAI Chat Completions', async () => {
    let capturedBody: Record<string, unknown> = {}
    const fetchImpl: FetchLike = async (_url, init) => {
      capturedBody = JSON.parse(String(init.body)) as Record<string, unknown>
      return jsonResponse({ choices: [{ message: { content: 'OK' } }] })
    }

    await testProviderConnection(
      { provider: 'openai', apiKey: 'sk-openai', model: 'gpt-6-astra' },
      fetchImpl
    )

    expect(capturedBody.reasoning_effort).toBe('low')
    expect('temperature' in capturedBody).toBe(false)
  })

  it('routes gpt-5.4-pro to OpenAI Responses API with max_output_tokens >= 16 and no temperature', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, init })
      return jsonResponse({
        object: 'response',
        status: 'completed',
        output: [
          {
            type: 'message',
            content: [{ type: 'output_text', text: 'OK' }]
          }
        ]
      })
    }

    const result = await testProviderConnection(
      { provider: 'openai', apiKey: 'sk-openai', model: 'gpt-5.4-pro' },
      fetchImpl
    )

    expect(result).toEqual({ response: 'OK' })
    expect(calls[0].url).toBe('https://api.openai.com/v1/responses')
    const body = JSON.parse(String(calls[0].init.body)) as Record<string, unknown>
    expect(body).toMatchObject({
      model: 'gpt-5.4-pro',
      max_output_tokens: 16,
      reasoning: { effort: 'medium' },
      prompt_cache_key: 'vowen-transcription-enhancer'
    })
    expect('temperature' in body).toBe(false)
  })

  it('deletes reasoning_effort when sending tools to OpenAI Chat Completions unless gpt-6 with none', async () => {
    const bodies: Array<Record<string, unknown>> = []
    const fetchImpl: FetchLike = async (_url, init) => {
      bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>)
      return jsonResponse({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_1',
                  type: 'function',
                  function: { name: 'open_app', arguments: '{"app":"Slack"}' }
                }
              ]
            }
          }
        ]
      })
    }

    const reply5 = await chooseProviderTools(
      { provider: 'openai', apiKey: 'sk-1', model: 'gpt-5.4-nano' },
      {
        systemPrompt: 'sys',
        userPrompt: 'open slack',
        tools: [
          {
            name: 'open_app',
            description: 'Open an app',
            parameters: { type: 'object', properties: { app: { type: 'string' } } }
          }
        ]
      },
      fetchImpl
    )

    expect(reply5.calls).toEqual([{ name: 'open_app', arguments: { app: 'Slack' } }])
    expect('reasoning_effort' in bodies[0]).toBe(false)

    await chooseProviderTools(
      { provider: 'openai', apiKey: 'sk-1', model: 'gpt-6-luna' },
      {
        systemPrompt: 'sys',
        userPrompt: 'open slack',
        tools: [
          {
            name: 'open_app',
            description: 'Open an app',
            parameters: { type: 'object', properties: { app: { type: 'string' } } }
          }
        ]
      },
      fetchImpl
    )

    expect(bodies[1].reasoning_effort).toBe('none')
  })
})

describe('Anthropic wire protocol', () => {
  it('sends X-Api-Key, anthropic-version, cache_control system block, and places images before text', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, init })
      return jsonResponse({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'Visible error is ENOENT.' }]
      })
    }

    const answer = await completeProviderVision(
      { provider: 'anthropic', apiKey: 'sk-ant-123', model: 'claude-haiku-4-5' },
      {
        systemPrompt: 'Answer concisely.',
        userPrompt: 'What error is on screen?',
        images: [{ base64: 'YWJj', mimeType: 'image/png' }],
        maxTokens: 220
      },
      fetchImpl
    )

    expect(answer).toBe('Visible error is ENOENT.')
    expect(calls[0].url).toBe('https://api.anthropic.com/v1/messages')
    const headers = calls[0].init.headers as Record<string, string>
    expect(headers['X-Api-Key']).toBe('sk-ant-123')
    expect(headers['anthropic-version']).toBe('2023-06-01')

    const body = JSON.parse(String(calls[0].init.body)) as {
      system: Array<{ type: string; cache_control?: unknown }>
      messages: Array<{ role: string; content: Array<{ type: string }> }>
      max_tokens: number
    }
    expect(body.max_tokens).toBe(220)
    expect(body.system[0].cache_control).toEqual({ type: 'ephemeral', ttl: '1h' })
    expect(body.messages[0].content.map((block) => block.type)).toEqual(['image', 'text'])
  })

  it('wraps non-object tool schemas for Anthropic and parses tool_use blocks', async () => {
    let sentTools: Array<Record<string, unknown>> = []
    const fetchImpl: FetchLike = async (_url, init) => {
      const body = JSON.parse(String(init.body)) as { tools: Array<Record<string, unknown>> }
      sentTools = body.tools
      return jsonResponse({
        stop_reason: 'tool_use',
        content: [{ type: 'tool_use', id: 'tu_1', name: 'raw_tool', input: { input: 'hello' } }]
      })
    }

    const reply = await chooseProviderTools(
      { provider: 'anthropic', apiKey: 'sk-ant', model: 'claude-sonnet-4-6' },
      {
        systemPrompt: 'sys',
        userPrompt: 'run it',
        tools: [
          {
            name: 'raw_tool',
            description: 'Takes a string',
            parameters: { type: 'string' }
          }
        ]
      },
      fetchImpl
    )

    expect(sentTools[0].input_schema).toEqual({
      type: 'object',
      properties: { input: { type: 'string' } },
      required: ['input']
    })
    expect(reply.calls).toEqual([{ name: 'raw_tool', arguments: { input: 'hello' } }])
  })
})

describe('Google Gemini wire protocol', () => {
  it('computes Vowen Gemini thinkingConfig and omits temperature on Gemini 3', () => {
    expect(getGeminiThinkingConfig('gemini-3.8-flash')).toEqual({ thinkingLevel: 'low' })
    expect(getGeminiThinkingConfig('gemini-3.5-flash-lite')).toEqual({ thinkingLevel: 'minimal' })
    expect(getGeminiThinkingConfig('gemini-3.1-pro-preview')).toEqual({ thinkingLevel: 'low' })
    expect(getGeminiThinkingConfig('gemini-2.5-pro')).toEqual({ thinkingBudget: 128 })
    expect(getGeminiThinkingConfig('gemini-2.5-flash')).toEqual({ thinkingBudget: 0 })
    expect(getGeminiThinkingConfig('gemini-2.0-flash')).toBeNull()

    expect(getGeminiTemperature('gemini-3.8-flash')).toBeNull()
    expect(getGeminiTemperature('gemini-2.5-flash')).toBe(0.7)

    expect(
      sanitizeGeminiSchema({
        type: 'OBJECT',
        additionalProperties: false,
        properties: { count: { type: 'INTEGER', enum: [1, 2, null] } },
        required: ['count']
      })
    ).toEqual({
      type: 'object',
      properties: { count: { type: 'integer', enum: [1, 2] } },
      required: ['count']
    })
  })

  it('sends x-goog-api-key and genai-js header, filters thought parts, and parses functionCall tools', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, init })
      return jsonResponse({
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [
                { thought: true, text: 'Internal thinking...' },
                { text: 'OK' }
              ]
            }
          }
        ]
      })
    }

    const res = await testProviderConnection(
      { provider: 'gemini', apiKey: 'AIza-test', model: 'gemini-3.8-flash' },
      fetchImpl
    )

    expect(res).toEqual({ response: 'OK' })
    expect(calls[0].url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent'
    )
    const headers = calls[0].init.headers as Record<string, string>
    expect(headers['x-goog-api-key']).toBe('AIza-test')
    expect(headers['x-goog-api-client']).toBe('genai-js/0.24.1')

    const body = JSON.parse(String(calls[0].init.body)) as {
      generationConfig: Record<string, unknown>
    }
    expect(body.generationConfig).toEqual({
      maxOutputTokens: 10,
      thinkingConfig: { thinkingLevel: 'low' }
    })

    const toolFetch: FetchLike = async () =>
      jsonResponse({
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [
                { thought: true, text: 'planning...' },
                { functionCall: { name: 'weather_get', args: { location: 'Tokyo' } } }
              ]
            }
          }
        ]
      })

    const toolReply = await chooseProviderTools(
      { provider: 'gemini', apiKey: 'AIza-test', model: 'gemini-2.5-flash' },
      {
        systemPrompt: 'sys',
        userPrompt: 'weather in Tokyo',
        tools: [
          {
            name: 'weather_get',
            description: 'Get weather',
            parameters: { type: 'object', properties: { location: { type: 'string' } } }
          }
        ]
      },
      toolFetch
    )
    expect(toolReply.calls).toEqual([{ name: 'weather_get', arguments: { location: 'Tokyo' } }])
  })
})

describe('Groq, DeepSeek, OpenRouter, Mistral wire protocols', () => {
  it('latches Groq reasoning_effort rejection on 400/422 and retries without it', async () => {
    const sentBodies: Array<Record<string, unknown>> = []
    let attempt = 0
    const fetchImpl: FetchLike = async (url, init) => {
      expect(url).toBe('https://api.groq.com/openai/v1/chat/completions')
      sentBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>)
      attempt += 1
      if (attempt === 1) {
        return jsonResponse(
          { error: { message: 'Unsupported parameter: reasoning_effort' } },
          400
        )
      }
      return jsonResponse({ choices: [{ message: { content: 'Cleaned text.' } }] })
    }

    const first = await completeProviderText(
      { provider: 'groq', apiKey: 'gsk_1', model: 'openai/gpt-oss-20b' },
      { systemPrompt: 'sys', userPrompt: 'raw text' },
      fetchImpl
    )
    expect(first).toBe('Cleaned text.')
    expect(sentBodies[0].reasoning_effort).toBe('low')
    expect(sentBodies[0].max_tokens).toBe(4096)
    expect('reasoning_effort' in sentBodies[1]).toBe(false)

    // Subsequent call uses session latch immediately.
    const second = await completeProviderText(
      { provider: 'groq', apiKey: 'gsk_1', model: 'openai/gpt-oss-20b' },
      { systemPrompt: 'sys', userPrompt: 'more text' },
      fetchImpl
    )
    expect(second).toBe('Cleaned text.')
    expect(sentBodies).toHaveLength(3)
    expect('reasoning_effort' in sentBodies[2]).toBe(false)
  })

  it('handles DeepSeek thinking disable + 400 latch and reasoning-only error', async () => {
    const urls: string[] = []
    const bodies: Array<Record<string, unknown>> = []
    let callCount = 0
    const fetchImpl: FetchLike = async (url, init) => {
      urls.push(url)
      bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>)
      callCount += 1
      if (callCount === 1) {
        return jsonResponse({ error: { message: 'Unknown parameter: thinking' } }, 422)
      }
      if (callCount === 2) {
        return jsonResponse({ choices: [{ message: { content: 'OK' } }] })
      }
      return jsonResponse({
        choices: [
          {
            finish_reason: 'length',
            message: { content: '', reasoning_content: 'thought only' }
          }
        ]
      })
    }

    const ok = await testProviderConnection(
      { provider: 'deepseek', apiKey: 'sk-ds', model: 'deepseek-flash' },
      fetchImpl
    )
    expect(ok).toEqual({ response: 'OK' })
    expect(urls[0]).toBe('https://api.deepseek.com/chat/completions')
    expect(bodies[0].thinking).toEqual({ type: 'disabled' })
    expect('thinking' in bodies[1]).toBe(false)

    await expect(
      completeProviderText(
        { provider: 'deepseek', apiKey: 'sk-ds', model: 'deepseek-v4-pro' },
        { systemPrompt: 'sys', userPrompt: 'hi' },
        fetchImpl
      )
    ).rejects.toThrow(/the entire response was reasoning output/i)
  })

  it('fetches and caches OpenRouter models, checks temperature support, and sends attribution headers', async () => {
    let modelsFetchCount = 0
    const fetchImpl: FetchLike = async (url, init) => {
      if (url === 'https://openrouter.ai/api/v1/models') {
        modelsFetchCount += 1
        return jsonResponse({
          data: [
            {
              id: 'z-text/model',
              name: 'Zeta Text',
              architecture: { input_modalities: ['text'] },
              supported_parameters: ['max_tokens']
            },
            {
              id: 'a-vision/model',
              name: 'Alpha Vision',
              architecture: { input_modalities: ['text', 'image'] },
              supported_parameters: ['temperature', 'max_tokens']
            }
          ]
        })
      }

      const headers = init.headers as Record<string, string>
      expect(headers['HTTP-Referer']).toBe('https://vowen.app')
      expect(headers['X-Title']).toBe('Vowen')
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      expect(body.provider).toEqual({ sort: 'latency' })
      expect(body.max_tokens).toBe(16)
      expect('temperature' in body).toBe(false)
      return jsonResponse({ choices: [{ message: { content: 'OK' } }] })
    }

    const models = await fetchOpenRouterModels(fetchImpl)
    expect(modelsFetchCount).toBe(1)
    expect(models).toEqual([
      { id: 'a-vision/model', label: 'Alpha Vision' },
      { id: 'z-text/model', label: 'Zeta Text', images: false }
    ])
    expect(getOpenRouterModelMetadata('z-text/model')).toEqual({
      inputModalities: ['text'],
      supportsTemperature: false
    })

    // Cached on second call within 1h.
    await fetchOpenRouterModels(fetchImpl)
    expect(modelsFetchCount).toBe(1)

    await testProviderConnection(
      { provider: 'openrouter', apiKey: 'sk-or', model: 'z-text/model' },
      fetchImpl
    )
  })

  it('sends Mistral reasoning_effort none and flattens array message content parts', async () => {
    let sentBody: Record<string, unknown> = {}
    const fetchImpl: FetchLike = async (url, init) => {
      expect(url).toBe('https://api.mistral.ai/v1/chat/completions')
      sentBody = JSON.parse(String(init.body)) as Record<string, unknown>
      return jsonResponse({
        choices: [
          {
            finish_reason: 'stop',
            message: {
              content: [
                { type: 'thinking', thinking: 'hmm' },
                { type: 'text', text: 'Hello ' },
                { type: 'text', text: 'Mistral' }
              ]
            }
          }
        ]
      })
    }

    const text = await completeProviderText(
      { provider: 'mistral', apiKey: 'sk-mis', model: 'mistral-small-latest' },
      { systemPrompt: 'sys', userPrompt: 'hi' },
      fetchImpl
    )

    expect(sentBody.reasoning_effort).toBe('none')
    expect(text).toBe('Hello Mistral')
  })
})

describe('Sarvam wire protocol & rules', () => {
  it('exposes Sarvam catalog, default model, and unconditional text-only vision capability', () => {
    expect(isBuiltInLanguageProviderId('sarvam')).toBe(true)
    expect(getDefaultLanguageModel('sarvam')).toBe('sarvam-105b')
    expect(getCatalogModelsForProvider('sarvam').map((opt) => opt.id)).toEqual([
      'sarvam-105b',
      'sarvam-105b-conversations'
    ])
    expect(modelAcceptsImages('sarvam', 'sarvam-105b')).toBe(false)
    expect(modelAcceptsImages('sarvam', 'sarvam-105b', { acceptsImages: true })).toBe(false)
  })

  it('sends dual auth headers, string messages, temperature, reasoning_effort null, and omits OpenAI-only params', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, init })
      return jsonResponse({ choices: [{ finish_reason: 'stop', message: { content: 'OK' } }] })
    }

    const res = await testProviderConnection(
      { provider: 'sarvam', apiKey: 'sk-sarvam-123', model: 'sarvam-105b' },
      fetchImpl
    )

    expect(res).toEqual({ response: 'OK' })
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://api.sarvam.ai/v1/chat/completions')
    const headers = calls[0].init.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer sk-sarvam-123')
    expect(headers['api-subscription-key']).toBe('sk-sarvam-123')

    const body = JSON.parse(String(calls[0].init.body)) as Record<string, unknown>
    expect(body).toMatchObject({
      model: 'sarvam-105b',
      max_tokens: 10,
      temperature: 0.7,
      reasoning_effort: null
    })
    expect('max_completion_tokens' in body).toBe(false)
    expect('prompt_cache_key' in body).toBe(false)
    expect(body.messages).toEqual([
      {
        role: 'system',
        content: 'You are a test assistant. Respond with only "OK" to confirm the connection is working.'
      },
      {
        role: 'user',
        content: 'Please confirm the connection is working by responding with "OK".'
      }
    ])
  })

  it('flattens array content blocks with newline and replaces empty tool content with (empty result)', () => {
    expect(
      normalizeSarvamMessages([
        {
          role: 'user',
          content: [
            { type: 'text', text: 'First line' },
            { type: 'image_url', image_url: { url: 'data:image/png;base64,abc' } },
            { type: 'text', text: 'Second line' }
          ]
        },
        { role: 'tool', content: '' },
        { role: 'tool', content: '   \n\t  ' },
        { role: 'tool', content: 'Tool output' }
      ])
    ).toEqual([
      { role: 'user', content: 'First line\nSecond line' },
      { role: 'tool', content: '(empty result)' },
      { role: 'tool', content: '(empty result)' },
      { role: 'tool', content: 'Tool output' }
    ])
  })

  it('latches Sarvam 400/422 reasoning_effort rejection, retries without it, and caches sarvam:<model>', async () => {
    const sentBodies: Array<Record<string, unknown>> = []
    let attempt = 0
    const fetchImpl: FetchLike = async (url, init) => {
      expect(url).toBe('https://api.sarvam.ai/v1/chat/completions')
      sentBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>)
      attempt += 1
      if (attempt === 1) {
        return jsonResponse(
          { error: { message: 'Unsupported parameter: reasoning_effort' } },
          422
        )
      }
      return jsonResponse({ choices: [{ finish_reason: 'stop', message: { content: 'Done.' } }] })
    }

    const first = await completeProviderText(
      { provider: 'sarvam', apiKey: 'sk-sarvam', model: 'sarvam-105b' },
      { systemPrompt: 'sys', userPrompt: 'raw' },
      fetchImpl
    )
    expect(first).toBe('Done.')
    expect(sentBodies[0].reasoning_effort).toBeNull()
    expect('reasoning_effort' in sentBodies[1]).toBe(false)

    // Subsequent request for sarvam:sarvam-105b omits reasoning_effort immediately.
    const second = await completeProviderText(
      { provider: 'sarvam', apiKey: 'sk-sarvam', model: 'sarvam-105b' },
      { systemPrompt: 'sys', userPrompt: 'more' },
      fetchImpl
    )
    expect(second).toBe('Done.')
    expect(sentBodies).toHaveLength(3)
    expect('reasoning_effort' in sentBodies[2]).toBe(false)
  })

  it('omits reasoning_effort when chooseProviderTools sends tools to Sarvam', async () => {
    let sentBody: Record<string, unknown> = {}
    const fetchImpl: FetchLike = async (_url, init) => {
      sentBody = JSON.parse(String(init.body)) as Record<string, unknown>
      return jsonResponse({
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_1',
                  type: 'function',
                  function: { name: 'open_app', arguments: '{"app":"Slack"}' }
                }
              ]
            }
          }
        ]
      })
    }

    const reply = await chooseProviderTools(
      { provider: 'sarvam', apiKey: 'sk-sarvam', model: 'sarvam-105b' },
      {
        systemPrompt: 'sys',
        userPrompt: 'open slack',
        tools: [
          {
            name: 'open_app',
            description: 'Open app',
            parameters: { type: 'object', properties: { app: { type: 'string' } } }
          }
        ]
      },
      fetchImpl
    )

    expect(reply.calls).toEqual([{ name: 'open_app', arguments: { app: 'Slack' } }])
    expect('reasoning_effort' in sentBody).toBe(false)
    expect(sentBody.tool_choice).toBe('auto')
    expect(Array.isArray(sentBody.tools)).toBe(true)
  })

  it('computes _sarvamOutputFit for unboundedOutput and throws outputTruncatedError on finish_reason length', async () => {
    expect(sarvamOutputFit('sarvam-105b', 300)).toBe(128000 - 100 - 2048)
    expect(sarvamOutputFit('sarvam-105b-conversations', 300)).toBe(8192)
    expect(sarvamOutputFit('sarvam-105b-conversations', 75000)).toBe(32000 - 25000 - 2048)
    expect(sarvamOutputFit('sarvam-105b-conversations', 77568)).toBeNull()
    expect(sarvamOutputFit('unknown-sarvam-model', 100)).toBeNull()

    const sentMaxTokens: number[] = []
    const fetchImpl: FetchLike = async (_url, init) => {
      const body = JSON.parse(String(init.body)) as { max_tokens: number }
      sentMaxTokens.push(body.max_tokens)
      return jsonResponse({ choices: [{ finish_reason: 'stop', message: { content: 'Summary' } }] })
    }

    await completeProviderText(
      { provider: 'sarvam', apiKey: 'sk-sarvam', model: 'sarvam-105b' },
      { systemPrompt: 'abc', userPrompt: 'def', unboundedOutput: true },
      fetchImpl
    )
    await completeProviderText(
      { provider: 'sarvam', apiKey: 'sk-sarvam', model: 'sarvam-105b-conversations' },
      { systemPrompt: 'abc', userPrompt: 'def', unboundedOutput: true },
      fetchImpl
    )
    await completeProviderText(
      { provider: 'sarvam', apiKey: 'sk-sarvam', model: 'sarvam-105b-conversations' },
      { systemPrompt: 's'.repeat(84000), userPrompt: 'u', unboundedOutput: true },
      fetchImpl
    )

    expect(sentMaxTokens).toEqual([128000 - Math.ceil(6 / 3) - 2048, 8192, 4096])

    const truncatedFetch: FetchLike = async () =>
      jsonResponse({ choices: [{ finish_reason: 'length', message: { content: 'partial' } }] })
    await expect(
      completeProviderText(
        { provider: 'sarvam', apiKey: 'sk-sarvam', model: 'sarvam-105b' },
        { systemPrompt: 'sys', userPrompt: 'hi', unboundedOutput: true },
        truncatedFetch
      )
    ).rejects.toThrow(
      'Sarvam (sarvam-105b) stopped before finishing the summary: it reached the most this model can write in one reply. Try a different model.'
    )
  })

  it('throws reasoning-only error when Sarvam returns empty content with reasoning_content or reasoning', async () => {
    const reasoningContentFetch: FetchLike = async () =>
      jsonResponse({
        choices: [
          {
            finish_reason: 'length',
            message: { content: '', reasoning_content: 'hidden reasoning' }
          }
        ]
      })

    await expect(
      completeProviderText(
        { provider: 'sarvam', apiKey: 'sk-sarvam', model: 'sarvam-105b' },
        { systemPrompt: 'sys', userPrompt: 'hi' },
        reasoningContentFetch
      )
    ).rejects.toThrow(
      'Sarvam returned no content (finish_reason: length; the entire response was reasoning output).'
    )

    const reasoningFieldFetch: FetchLike = async () =>
      jsonResponse({
        choices: [
          {
            finish_reason: 'stop',
            message: { content: null, reasoning: 'only reasoning' }
          }
        ]
      })

    await expect(
      completeProviderText(
        { provider: 'sarvam', apiKey: 'sk-sarvam', model: 'sarvam-105b' },
        { systemPrompt: 'sys', userPrompt: 'hi' },
        reasoningFieldFetch
      )
    ).rejects.toThrow(
      'Sarvam returned no content (finish_reason: stop; the entire response was reasoning output).'
    )
  })
})

describe('Custom API protocol & format detection', () => {
  it('detects completions first and falls back to responses when completions fails', async () => {
    const urls: string[] = []
    const fetchImpl: FetchLike = async (url, init) => {
      urls.push(url)
      const headers = init.headers as Record<string, string>
      expect(headers.Authorization).toBeUndefined()
      if (url.endsWith('/chat/completions')) {
        return textResponse('Not found', 404)
      }
      return jsonResponse({
        object: 'response',
        status: 'completed',
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'OK' }] }]
      })
    }

    const detected = await detectCustomAPIFormat(
      { provider: 'custom', apiKey: '', model: 'llama3.2', baseUrl: 'http://localhost:11434/v1/' },
      fetchImpl
    )

    expect(isLanguageModelProviderId('custom')).toBe(true)
    expect(isLanguageModelProviderId('custom_123')).toBe(false)
    expect(getDefaultLanguageModel('custom')).toBe('gpt-4o-mini')
    expect(getLanguageProviderDisplayName('custom')).toBe('Custom API')

    expect(urls).toEqual([
      'http://localhost:11434/v1/chat/completions',
      'http://localhost:11434/v1/responses'
    ])
    expect(detected).toEqual({ format: 'responses', response: 'OK' })
  })

  it('throws Vowen custom_api_no_format when both completions and responses fail', async () => {
    const fetchImpl: FetchLike = async () => textResponse('Bad Gateway', 502)

    await expect(
      testProviderConnection(
        { provider: 'custom', apiKey: '', model: 'gpt-4o-mini', baseUrl: 'http://127.0.0.1:9999/v1' },
        fetchImpl
      )
    ).rejects.toThrow(
      'Custom API server did not respond to either chat/completions or responses format. Check your Base URL and model name.'
    )
  })

  it('supports JSON tool_calls fallback and detects reasoning-only responses on custom APIs', async () => {
    const toolFetch: FetchLike = async () =>
      jsonResponse({
        choices: [
          {
            message: {
              content: '{"tool_calls":[{"name":"open_app","arguments":{"app":"Notion"}}]}'
            }
          }
        ]
      })

    const toolReply = await chooseProviderTools(
      {
        provider: 'custom',
        apiKey: 'opt-key',
        model: 'local-model',
        baseUrl: 'http://localhost:8000/v1',
        customApiFormat: 'completions'
      },
      {
        systemPrompt: 'sys',
        userPrompt: 'open notion',
        tools: [{ name: 'open_app', description: 'Open app', parameters: { type: 'object' } }]
      },
      toolFetch
    )
    expect(toolReply).toEqual({
      calls: [{ name: 'open_app', arguments: { app: 'Notion' } }],
      content: null
    })

    const reasoningOnlyFetch: FetchLike = async () =>
      jsonResponse({
        choices: [{ message: { content: null, reasoning_content: 'ran out of budget' } }]
      })
    await expect(
      completeProviderText(
        {
          provider: 'custom',
          apiKey: '',
          model: 'thinking-model',
          baseUrl: 'http://localhost:8000/v1'
        },
        { systemPrompt: 'sys', userPrompt: 'hi' },
        reasoningOnlyFetch
      )
    ).rejects.toThrow(/spent its entire token budget on reasoning/i)
  })
})

describe('Vision capability rules, enforcement, and learned text-only fallback', () => {
  it('evaluates Vowen modelAcceptsImages rules and 30-day learned TTL', () => {
    const now = 1_700_000_000_000
    expect(modelAcceptsImages('openai', 'gpt-5.4-nano')).toBe(true)
    expect(modelAcceptsImages('openai', 'o3-mini')).toBe(false)
    expect(modelAcceptsImages('groq', 'openai/gpt-oss-20b')).toBe(false)
    expect(modelAcceptsImages('groq', 'qwen/qwen3.8-27b')).toBe(false)
    expect(modelAcceptsImages('groq', 'meta-llama/llama-4-scout-17b-16e-instruct')).toBe(true)
    expect(modelAcceptsImages('deepseek', 'deepseek-flash')).toBe(true)
    expect(modelAcceptsImages('deepseek', 'deepseek-v4-pro')).toBe(false)
    expect(modelAcceptsImages('mistral', 'mistral-small-latest')).toBe(true)
    expect(modelAcceptsImages('mistral', 'codestral-latest')).toBe(false)
    expect(modelAcceptsImages('custom', 'llava')).toBe(false)
    expect(modelAcceptsImages('custom', 'llava', { acceptsImages: true })).toBe(true)

    // Learned TTL expires after 30 days.
    expect(
      modelAcceptsImages('openai', 'gpt-5.4-nano', {
        learned: { 'openai::gpt-5.4-nano': now - 1000 },
        now
      })
    ).toBe(false)
    expect(
      modelAcceptsImages('openai', 'gpt-5.4-nano', {
        learned: { 'openai::gpt-5.4-nano': now - 31 * 24 * 60 * 60 * 1000 },
        now
      })
    ).toBe(true)
  })

  it('rejects vision calls on text-only models before hitting fetch, and invokes onLearnedTextOnly on image rejection errors', async () => {
    const fetchSpy = vi.fn()
    await expect(
      completeProviderVision(
        { provider: 'groq', apiKey: 'gsk', model: 'openai/gpt-oss-20b' },
        {
          systemPrompt: 'sys',
          userPrompt: 'what is on screen?',
          images: [{ base64: 'YWJj', mimeType: 'image/png' }]
        },
        fetchSpy as unknown as FetchLike
      )
    ).rejects.toBeInstanceOf(ProviderVisionUnsupportedError)
    expect(fetchSpy).not.toHaveBeenCalled()

    const learned: Array<{ provider: string; model: string }> = []
    const rejectFetch: FetchLike = async () =>
      jsonResponse({ error: { message: 'This model does not support image_url input.' } }, 400)

    const customCfg: ProviderRuntimeConfig = {
      provider: 'custom',
      apiKey: '',
      model: 'text-only-local',
      baseUrl: 'http://localhost:11434/v1',
      acceptsImages: true
    }

    await expect(
      completeProviderVision(
        customCfg,
        {
          systemPrompt: 'sys',
          userPrompt: 'what is on screen?',
          images: [{ base64: 'YWJj', mimeType: 'image/png' }],
          onLearnedTextOnly: (provider, model) => learned.push({ provider, model })
        },
        rejectFetch
      )
    ).rejects.toBeInstanceOf(ProviderVisionUnsupportedError)

    expect(learned).toEqual([{ provider: 'custom', model: 'text-only-local' }])
    expect(isImageRejectionError('Model does not support image input')).toBe(true)
    expect(shouldRetryWithoutImages({ status: 415, message: 'Unsupported media type' })).toBe(true)
  })
})

describe('formatProviderConnectionError', () => {
  it('strips SDK prefixes, maps 429/401/network, and truncates long errors at 300 chars', () => {
    expect(
      formatProviderConnectionError(
        new Error('[GoogleGenerativeAI Error]: API key not valid. Please pass a valid API key.')
      )
    ).toBe('Invalid API key. Please check your API key and try again.')

    expect(
      formatProviderConnectionError(new Error('Error fetching from https://api.groq.com: 429 quota exceeded'))
    ).toBe(
      'API quota exceeded. Your API plan has reached its usage limit. Please check your billing details or try a different model.'
    )

    expect(formatProviderConnectionError(new Error('connect ECONNREFUSED 127.0.0.1:11434'))).toBe(
      'Network error. Please check your internet connection and try again. If other apps are online, a VPN, proxy, firewall, or antivirus scanning HTTPS traffic may be blocking the request.'
    )

    const longMessage = 'x'.repeat(350)
    expect(formatProviderConnectionError(new Error(longMessage))).toBe(`${'x'.repeat(300)}...`)
  })
})
