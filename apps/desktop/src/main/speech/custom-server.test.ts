import { describe, expect, it, vi } from 'vitest'
import {
  customServerUrl,
  testCustomServer,
  transcribeWithCustomServer,
  type CustomServerFetchLike
} from './custom-server'

function wavBytes(byteLength = 64): Uint8Array {
  return new Uint8Array(byteLength).fill(0x2a)
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

describe('customServerUrl', () => {
  it('appends /v1/<endpoint> for root URLs and strips trailing slashes', () => {
    expect(customServerUrl('http://127.0.0.1:52625', 'models')).toBe(
      'http://127.0.0.1:52625/v1/models'
    )
    expect(customServerUrl('  http://127.0.0.1:52625///  ', 'audio/transcriptions')).toBe(
      'http://127.0.0.1:52625/v1/audio/transcriptions'
    )
  })

  it('appends /<endpoint> when baseUrl already includes a subpath', () => {
    expect(customServerUrl('https://speech.example.com/v1', 'models')).toBe(
      'https://speech.example.com/v1/models'
    )
    expect(customServerUrl('https://speech.example.com/openai/v1/', 'audio/transcriptions')).toBe(
      'https://speech.example.com/openai/v1/audio/transcriptions'
    )
  })

  it('returns the URL unchanged when it already ends with /<endpoint>', () => {
    expect(customServerUrl('http://127.0.0.1:52625/v1/models/', 'models')).toBe(
      'http://127.0.0.1:52625/v1/models'
    )
    expect(
      customServerUrl('http://127.0.0.1:52625/v1/audio/transcriptions', 'audio/transcriptions')
    ).toBe('http://127.0.0.1:52625/v1/audio/transcriptions')
  })

  it('rejects non-HTTP protocols and malformed URLs', () => {
    expect(() => customServerUrl('ftp://127.0.0.1:52625', 'models')).toThrow('Invalid protocol')
    expect(() => customServerUrl('file:///etc/passwd', 'models')).toThrow('Invalid protocol')
    expect(() => customServerUrl('localhost:52625', 'models')).toThrow()
    expect(() => customServerUrl('not a url', 'models')).toThrow()
  })
})

describe('testCustomServer', () => {
  it('rejects blank and invalid URLs without calling fetch', async () => {
    const fetchMock = vi.fn<CustomServerFetchLike>()

    await expect(testCustomServer({ baseUrl: '   ' }, fetchMock)).resolves.toEqual({
      success: false,
      error: 'Server URL is required.'
    })
    await expect(testCustomServer({ baseUrl: 'localhost:52625' }, fetchMock)).resolves.toEqual({
      success: false,
      error: 'That does not look like a valid URL. Include http:// or https://.'
    })
    await expect(testCustomServer({ baseUrl: 'ftp://example.com' }, fetchMock)).resolves.toEqual({
      success: false,
      error: 'That does not look like a valid URL. Include http:// or https://.'
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends Bearer authorization when apiKey is provided and rejects 401/403', async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = []
    const fetchImpl: CustomServerFetchLike = async (url, init) => {
      calls.push({ url, headers: (init?.headers as Record<string, string>) ?? {} })
      return new Response('Unauthorized', { status: 401 })
    }

    const res401 = await testCustomServer(
      { baseUrl: 'http://127.0.0.1:52625', apiKey: '  secret-key  ' },
      fetchImpl
    )
    expect(res401).toEqual({
      success: false,
      error: 'Server reached, but it rejected the API key.'
    })
    expect(calls[0]).toEqual({
      url: 'http://127.0.0.1:52625/v1/models',
      headers: { Authorization: 'Bearer secret-key' }
    })

    const res403 = await testCustomServer(
      { baseUrl: 'http://127.0.0.1:52625' },
      async () => new Response('Forbidden', { status: 403 })
    )
    expect(res403).toEqual({
      success: false,
      error: 'Server reached, but it rejected the API key.'
    })
  })

  it('maps ECONNREFUSED, ENOTFOUND, and timeouts to clear messages', async () => {
    const refusedErr = Object.assign(new Error('fetch failed'), {
      cause: { code: 'ECONNREFUSED' }
    })
    await expect(
      testCustomServer({ baseUrl: 'http://127.0.0.1:52625' }, async () => {
        throw refusedErr
      })
    ).resolves.toEqual({
      success: false,
      error: 'Nothing is listening at http://127.0.0.1:52625. Make sure the server is running.'
    })

    await expect(
      testCustomServer({ baseUrl: 'http://missing.invalid' }, async () => {
        throw new Error('getaddrinfo ENOTFOUND missing.invalid')
      })
    ).resolves.toEqual({
      success: false,
      error: 'Server not found at http://missing.invalid. Check the URL.'
    })

    const timeoutErr = new Error('The operation timed out')
    timeoutErr.name = 'TimeoutError'
    await expect(
      testCustomServer({ baseUrl: 'http://127.0.0.1:52625' }, async () => {
        throw timeoutErr
      })
    ).resolves.toEqual({
      success: false,
      error: 'http://127.0.0.1:52625 did not respond within 10 seconds.'
    })
  })

  it('allows servers returning 404 or non-JSON on /models for single-model compatibility', async () => {
    await expect(
      testCustomServer(
        { baseUrl: 'http://127.0.0.1:52625', model: 'Local' },
        async () => new Response('Not Found', { status: 404 })
      )
    ).resolves.toEqual({ success: true })

    await expect(
      testCustomServer(
        { baseUrl: 'http://127.0.0.1:52625', model: 'Local' },
        async () => new Response('OK', { status: 200, headers: { 'content-type': 'text/plain' } })
      )
    ).resolves.toEqual({ success: true })
  })

  it('accepts empty model or matching model ID from /models JSON data', async () => {
    const modelsFetch: CustomServerFetchLike = async () =>
      jsonResponse({
        data: [{ id: '.nemotron-speech-streaming-en-0.6b.q8_0.gguf' }, { id: 'whisper-large-v3' }]
      })

    await expect(
      testCustomServer({ baseUrl: 'http://127.0.0.1:52625', model: '' }, modelsFetch)
    ).resolves.toEqual({ success: true })

    await expect(
      testCustomServer(
        { baseUrl: 'http://127.0.0.1:52625', model: '  whisper-large-v3  ' },
        modelsFetch
      )
    ).resolves.toEqual({ success: true })

    await expect(
      testCustomServer(
        { baseUrl: 'http://127.0.0.1:52625', model: 'Local' },
        async () => jsonResponse({ data: [] })
      )
    ).resolves.toEqual({ success: true })
  })

  it('rejects a non-empty model when /models returns non-empty IDs without that model', async () => {
    const result = await testCustomServer(
      { baseUrl: 'http://127.0.0.1:52625', model: 'Local' },
      async () =>
        jsonResponse({
          data: [{ id: '.nemotron-speech-streaming-en-0.6b.q8_0.gguf' }]
        })
    )

    expect(result.success).toBe(false)
    expect(result.error).toContain('Local')
    expect(result.error).toContain('.nemotron-speech-streaming-en-0.6b.q8_0.gguf')
    expect(result.error).toMatch(/leave model name blank/i)
  })
})

describe('transcribeWithCustomServer', () => {
  it('requires a non-blank baseUrl', async () => {
    await expect(
      transcribeWithCustomServer(wavBytes(), { baseUrl: '   ' }, vi.fn())
    ).rejects.toThrow(/base URL is required/i)
  })

  it('sends multipart file, response_format, optional model, language, and Bearer auth', async () => {
    const seen: Array<{
      url: string
      method: string | undefined
      headers: Record<string, string>
      fileName: string | null
      fileType: string | null
      format: FormDataEntryValue | null
      model: FormDataEntryValue | null
      language: FormDataEntryValue | null
    }> = []

    const fetchImpl: CustomServerFetchLike = async (url, init) => {
      const form = init?.body as FormData
      const file = form.get('file') as File | null
      seen.push({
        url,
        method: init?.method,
        headers: (init?.headers as Record<string, string>) ?? {},
        fileName: file?.name ?? null,
        fileType: file?.type ?? null,
        format: form.get('response_format'),
        model: form.get('model'),
        language: form.get('language')
      })
      return jsonResponse({ text: 'hello world' })
    }

    await expect(
      transcribeWithCustomServer(
        wavBytes(),
        {
          baseUrl: 'http://127.0.0.1:52625',
          model: 'whisper-large-v3',
          language: 'en',
          apiKey: 'sk-custom'
        },
        fetchImpl
      )
    ).resolves.toBe('hello world')

    await expect(
      transcribeWithCustomServer(
        wavBytes(),
        {
          baseUrl: 'https://speech.example.com/v1',
          model: '   ',
          language: 'auto'
        },
        fetchImpl
      )
    ).resolves.toBe('hello world')

    expect(seen).toEqual([
      {
        url: 'http://127.0.0.1:52625/v1/audio/transcriptions',
        method: 'POST',
        headers: { Authorization: 'Bearer sk-custom' },
        fileName: 'audio.wav',
        fileType: 'audio/wav',
        format: 'json',
        model: 'whisper-large-v3',
        language: 'en'
      },
      {
        url: 'https://speech.example.com/v1/audio/transcriptions',
        method: 'POST',
        headers: {},
        fileName: 'audio.wav',
        fileType: 'audio/wav',
        format: 'json',
        model: null,
        language: null
      }
    ])
  })

  it('parses JSON { text } or plain text and rejects malformed JSON responses', async () => {
    await expect(
      transcribeWithCustomServer(
        wavBytes(),
        { baseUrl: 'http://127.0.0.1:52625' },
        async () => new Response('plain transcript', { status: 200 })
      )
    ).resolves.toBe('plain transcript')

    await expect(
      transcribeWithCustomServer(
        wavBytes(),
        { baseUrl: 'http://127.0.0.1:52625' },
        async () => jsonResponse({ result: 'missing text field' })
      )
    ).rejects.toThrow('Unexpected response format from custom transcription server')
  })

  it('maps 401/403, server errors, and network errors', async () => {
    await expect(
      transcribeWithCustomServer(
        wavBytes(),
        { baseUrl: 'http://127.0.0.1:52625' },
        async () => new Response('Denied', { status: 403 })
      )
    ).rejects.toThrow('Server reached, but it rejected the API key.')

    await expect(
      transcribeWithCustomServer(
        wavBytes(),
        { baseUrl: 'http://127.0.0.1:52625' },
        async () => new Response('Internal failure', { status: 500 })
      )
    ).rejects.toThrow('Internal failure')

    await expect(
      transcribeWithCustomServer(
        wavBytes(),
        { baseUrl: 'http://127.0.0.1:52625' },
        async () => {
          throw new Error('connect ECONNREFUSED 127.0.0.1:52625')
        }
      )
    ).rejects.toThrow(/Cannot connect to custom server/i)
  })

  it('retries once without model when 404 or 400 indicates unknown_model or unavailable model', async () => {
    const requests: Array<{ form: FormData; auth?: string }> = []
    let attempt = 0
    const fetchImpl: CustomServerFetchLike = async (_url, init) => {
      attempt += 1
      requests.push({
        form: init?.body as FormData,
        auth: (init?.headers as Record<string, string> | undefined)?.Authorization
      })
      if (attempt === 1) {
        return jsonResponse(
          { error: { code: 'unknown_model', message: 'The requested model is not available' } },
          404
        )
      }
      return jsonResponse({ text: 'recovered without model' })
    }

    const transcript = await transcribeWithCustomServer(
      wavBytes(128),
      {
        baseUrl: 'http://127.0.0.1:52625',
        model: 'Local',
        language: 'en',
        apiKey: 'sk-test'
      },
      fetchImpl
    )

    expect(transcript).toBe('recovered without model')
    expect(requests).toHaveLength(2)
    expect(requests[0].form).not.toBe(requests[1].form)
    expect(requests[0].form.get('model')).toBe('Local')
    expect(requests[1].form.get('model')).toBeNull()
    expect(requests[1].form.get('response_format')).toBe('json')
    expect(requests[1].form.get('language')).toBe('en')
    expect((requests[1].form.get('file') as File | null)?.size).toBe(128)
    expect(requests[1].auth).toBe('Bearer sk-test')

    // Also retries on HTTP 400 containing "requested model is not available"
    let calls400 = 0
    const models400: Array<FormDataEntryValue | null> = []
    const res400 = await transcribeWithCustomServer(
      wavBytes(),
      { baseUrl: 'http://127.0.0.1:52625', model: 'Local' },
      async (_url, init) => {
        calls400 += 1
        models400.push((init?.body as FormData).get('model'))
        if (calls400 === 1) {
          return new Response('Requested model is not available on this host', { status: 400 })
        }
        return jsonResponse({ text: 'ok after 400' })
      }
    )
    expect(res400).toBe('ok after 400')
    expect(models400).toEqual(['Local', null])
  })

  it('propagates the retry error if the fallback request without model also fails', async () => {
    let calls = 0
    const fetchImpl: CustomServerFetchLike = async () => {
      calls += 1
      if (calls === 1) {
        return jsonResponse({ error: { code: 'unknown_model' } }, 404)
      }
      return new Response('Backend overloaded', { status: 503 })
    }

    await expect(
      transcribeWithCustomServer(
        wavBytes(),
        { baseUrl: 'http://127.0.0.1:52625', model: 'Local' },
        fetchImpl
      )
    ).rejects.toThrow('Backend overloaded')
    expect(calls).toBe(2)
  })

  it('never retries when no model was sent or when the request is aborted', async () => {
    let noModelCalls = 0
    await expect(
      transcribeWithCustomServer(
        wavBytes(),
        { baseUrl: 'http://127.0.0.1:52625' },
        async () => {
          noModelCalls += 1
          return jsonResponse({ error: { code: 'unknown_model' } }, 404)
        }
      )
    ).rejects.toThrow(/unknown_model/)
    expect(noModelCalls).toBe(1)

    const controller = new AbortController()
    let abortedCalls = 0
    await expect(
      transcribeWithCustomServer(
        wavBytes(),
        { baseUrl: 'http://127.0.0.1:52625', model: 'Local', signal: controller.signal },
        async () => {
          abortedCalls += 1
          controller.abort()
          return jsonResponse(
            { error: { code: 'unknown_model', message: 'The requested model is not available' } },
            404
          )
        }
      )
    ).rejects.toThrow()
    expect(abortedCalls).toBe(1)
  })
})
