import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToolRegistry } from './assistant/registry'
import { AssistantService } from './assistant/service'
import { EvalRecording } from './eval-recording'

const key = 'fake-eval-secret'
let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'eval-recording-test-'))
})

afterEach(() => {
  vi.unstubAllGlobals()
  rmSync(root, { recursive: true, force: true })
})

function read(recording: EvalRecording) {
  const json = readFileSync(recording.file, 'utf8')
  expect(json).not.toContain(key)
  expect(json).not.toContain('private-header')
  return JSON.parse(json)
}

describe('EvalRecording', () => {
  it('keeps a successful provider reply usable when recording its body fails', async () => {
    const reply = new Response('valid reply')
    vi.spyOn(reply, 'clone').mockImplementation(() => { throw new Error('copy failed') })
    const fetch = vi.fn().mockResolvedValue(reply)
    vi.stubGlobal('fetch', fetch)
    const recording = new EvalRecording('screen-focus', 'page', {}, key, root)

    const response = await recording.fetch('https://example.invalid/chat')

    expect(response).toBe(reply)
    expect(await response.text()).toBe('valid reply')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(read(recording).calls[0].error).toContain('copy failed')
  })

  it('records the real assistant routing, tool selection and vision requests with one screenshot', async () => {
    const question = 'summarize this page'
    const imageBase64 = '/9j/2Q=='
    const recording = new EvalRecording('screen-focus', 'page', { question }, key, root)
    const responses = [
      { content: '{"categories":["screen"]}' },
      {
        content: null,
        tool_calls: [{ id: 'call1', type: 'function', function: { name: 'look_at_screen', arguments: '{}' } }]
      },
      { content: 'Example answer.' }
    ].map(message => JSON.stringify({ choices: [{ message }] }))
    const fetch = vi.fn()
    for (const raw of responses) fetch.mockResolvedValueOnce(new Response(raw))
    vi.stubGlobal('fetch', fetch)
    const service = new AssistantService({
      registry: new ToolRegistry(),
      getLanguageModelConfig: () => ({
        provider: 'groq',
        model: 'qwen/qwen3.8-27b',
        visionModel: 'qwen/qwen3.8-27b',
        apiKey: key
      }),
      groqFetch: recording.fetch as typeof globalThis.fetch
    })

    const result = await service.act(question)
    expect(JSON.stringify(result)).toContain('look_at_screen')
    recording.step('act', result)
    recording.screenshot(imageBase64)
    const final = await recording.run(() => service.askScreen({ question, imageBase64, marked: false }))

    expect(fetch).toHaveBeenCalledTimes(3)
    const saved = read(recording)
    expect(saved.steps).toEqual([{ name: 'act', response: result }])
    expect(saved.calls.map((call: { rawResponse: string }) => call.rawResponse)).toEqual(responses)
    expect(saved.calls[2].requestBody).toContain('data:image/jpeg;base64,' + imageBase64)
    expect(saved.screenshots).toHaveLength(1)
    expect(saved.finalResponse).toEqual(final)
    expect(JSON.stringify(saved.finalResponse)).toContain('Example answer.')
  })

  it('preserves intermediate results and rethrows the original failure from run', async () => {
    const recording = new EvalRecording('screen-focus', 'page', {}, key, root)
    const error = new Error('Vision failed ' + key)
    const result = { action: 'look_at_screen' }
    recording.step('act', result)
    expect(read(recording).steps).toEqual([{ name: 'act', response: result }])
    result.action = 'changed'
    await expect(recording.run(async () => { throw error })).rejects.toBe(error)
    const saved = read(recording)
    expect(saved.steps).toEqual([{ name: 'act', response: { action: 'look_at_screen' } }])
    expect(saved.error).toContain('Vision failed')
  })

  it('preserves the request, raw reply and screenshots without consuming the provider response', async () => {
    const images = [
      ['jpeg', '/9j/2Q=='],
      ['png', 'iVBORw0KGgo=']
    ]
    const body = JSON.stringify({
      messages: [
        { role: 'system', content: 'Read the marked area.' },
        { role: 'user', content: [
          { type: 'text', text: 'How much is due?' },
          ...images.map(([type, data]) => ({
            type: 'image_url', image_url: { url: `data:image/${type};base64,${data}` }
          }))
        ] }
      ],
      tools: [{ type: 'function', function: { name: 'answer', parameters: { type: 'object' } } }]
    }, null, 2)
    const raw = '{ "choices": [{"message":{"content":"$12"}}] }\n'
    const fetch = vi.fn().mockResolvedValue(new Response(raw, { headers: { 'x-trace': 'private-header' } }))
    vi.stubGlobal('fetch', fetch)
    const context = { question: 'How much is due?' }
    const recording = new EvalRecording('screen', 'bill', context, key, root)
    const url = 'https://example.invalid/chat'
    const init = { method: 'POST', body, headers: { authorization: 'Bearer ' + key, cookie: 'private-header' } }
    const response = await recording.fetch(url, init)
    expect(await response.text()).toBe(raw)
    recording.step('vision', { answer: '$12' })
    recording.finish({ message: '$12' })

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(url, init)
    const saved = read(recording)
    expect(saved).toMatchObject({
      suite: 'screen', id: 'bill', context,
      calls: [{ requestBody: body, status: 200, rawResponse: raw }],
      steps: [{ name: 'vision', response: { answer: '$12' } }],
      finalResponse: { message: '$12' }
    })
    expect(saved.screenshots).toHaveLength(2)
    images.forEach(([, data], index) => {
      const file = saved.screenshots[index]
      expect(isAbsolute(file)).toBe(false)
      expect(file).toMatch(index === 0 ? /\.jpe?g$/i : /\.png$/i)
      expect(readFileSync(join(dirname(recording.file), file))).toEqual(Buffer.from(data!, 'base64'))
    })
  })

  it('records non-JSON rate limits and network errors in order and redacts echoed secrets', async () => {
    const error = new Error('Disconnected ' + key)
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response('Slow down ' + key, { status: 429 }))
      .mockRejectedValueOnce(error)
    vi.stubGlobal('fetch', fetch)
    const recording = new EvalRecording('screen', 'error', { note: key }, key, root)
    const request = new Request('https://example.invalid/chat', { method: 'POST', body: 'Hello ' + key })
    const response = await recording.fetch(request)
    expect(response.status).toBe(429)
    expect(await response.text()).toBe('Slow down ' + key)
    await expect(recording.fetch(new URL(request.url))).rejects.toBe(error)
    recording.fail(error)

    expect(fetch).toHaveBeenCalledTimes(2)
    const saved = read(recording)
    expect(saved.calls).toHaveLength(2)
    expect(saved.calls[0]).toMatchObject({
      requestBody: expect.stringContaining('Hello'),
      status: 429,
      rawResponse: expect.stringContaining('Slow down')
    })
    expect(saved.calls[1].error).toContain('Disconnected')
    expect(saved.error).toContain('Disconnected')
  })

  it('keeps separate results for repeated cases that never need a model call', () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const first = new EvalRecording('polish', 'none', {}, key, root)
    const second = new EvalRecording('polish', 'none', {}, key, root)
    first.finish('Original ' + key)
    second.finish('Second')
    expect(first.file).not.toBe(second.file)
    expect(read(first)).toMatchObject({
      calls: [], screenshots: [], steps: [], finalResponse: expect.stringContaining('Original')
    })
    expect(read(second).finalResponse).toBe('Second')
    expect(fetch).not.toHaveBeenCalled()
  })
})
