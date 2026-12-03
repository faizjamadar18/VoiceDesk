import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
  openAISupportsTemperature,
  ProviderVisionUnsupportedError,
  sanitizeGeminiSchema,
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

