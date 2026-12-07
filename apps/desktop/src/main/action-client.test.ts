import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ACTION_TIMEOUT_MS,
  HttpActionClient,
  SCREEN_TIMEOUT_MS,
  type ActTurnImage,
  type ActTurnShot
} from './action-client'

afterEach(() => {
  vi.useRealTimers()
})

describe('HttpActionClient.act multimodal & timeout behavior', () => {
  it('posts plain transcript without optional multimodal fields and times out at ACTION_TIMEOUT_MS', async () => {
    vi.useFakeTimers()
    const requests: Array<{ url: string; body: Record<string, unknown> }> = []

    const client = new HttpActionClient({
      baseUrl: 'http://127.0.0.1:8765/',
      fetch: async (url, init) => {
        requests.push({
          url,
          body: JSON.parse(String(init.body)) as Record<string, unknown>
        })
        return new Response(
          JSON.stringify({ status: 'ok', action: 'answer', message: 'Hi' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
    })

    const res = await client.act('hello')
    expect(res.status).toBe('ok')
    expect(requests).toEqual([
      { url: 'http://127.0.0.1:8765/act', body: { transcript: 'hello' } }
    ])

    const hangingClient = new HttpActionClient({
      baseUrl: 'http://127.0.0.1:8765',
      fetch: (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        })
    })

    const pending = hangingClient.act('slow').catch((err: unknown) => err)
    await vi.advanceTimersByTimeAsync(ACTION_TIMEOUT_MS - 1)
    let settled = false
    void pending.then(() => {
      settled = true
    })
    await Promise.resolve()
    expect(settled).toBe(false)

    await vi.advanceTimersByTimeAsync(1)
    const err = await pending
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toBe(
      `Action request timed out after ${ACTION_TIMEOUT_MS}ms`
    )
  })

  it('forwards targetEditable, turnShots, and images in POST /act payload and uses SCREEN_TIMEOUT_MS', async () => {
    vi.useFakeTimers()
    const bodies: Array<Record<string, unknown>> = []
    const shot: ActTurnShot = {
      badge: 1,
      appName: 'VS Code',
      windowTitle: 'index.ts',
      dataBase64: 'AQID',
      thumbDataUrl: 'data:image/jpeg;base64,AQID',
      voicedMsAtCapture: 420,
      capturedAtMs: 123456
    }
    const image: ActTurnImage = {
      imageBase64: 'iVBORw0KGgo=',
      mimeType: 'image/png',
      label: 'Screenshot 1'
    }

    const client = new HttpActionClient({
      baseUrl: 'http://127.0.0.1:8765',
      fetch: async (_url, init) => {
        bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>)
        return new Response(
          JSON.stringify({ status: 'ok', action: 'create_prompt', message: 'Staged' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
    })

    await client.act('make a prompt for this', {
      selectedText: 'const x = 1',
      targetEditable: false,
      turnShots: [shot],
      images: [image]
    })

    expect(bodies[0]).toEqual({
      transcript: 'make a prompt for this',
      selectedText: 'const x = 1',
      targetEditable: false,
      turnShots: [shot],
      images: [image]
    })

    await client.act('is target null?', { targetEditable: null })
    expect(bodies[1]).toEqual({
      transcript: 'is target null?',
      targetEditable: null
    })

    const hangingClient = new HttpActionClient({
      baseUrl: 'http://127.0.0.1:8765',
      fetch: (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        })
    })

    const imagePending = hangingClient.act('what is on screen?', { images: [image] }).catch((e) => e)
    await vi.advanceTimersByTimeAsync(ACTION_TIMEOUT_MS)
    let imageSettled = false
    void imagePending.then(() => {
      imageSettled = true
    })
    await Promise.resolve()
    expect(imageSettled).toBe(false)

    await vi.advanceTimersByTimeAsync(SCREEN_TIMEOUT_MS - ACTION_TIMEOUT_MS)
    const imageErr = await imagePending
    expect((imageErr as Error).message).toBe(
      `Action request timed out after ${SCREEN_TIMEOUT_MS}ms`
    )

    const shotPending = hangingClient.act('prompt', { turnShots: [shot] }).catch((e) => e)
    await vi.advanceTimersByTimeAsync(ACTION_TIMEOUT_MS)
    let shotSettled = false
    void shotPending.then(() => {
      shotSettled = true
    })
    await Promise.resolve()
    expect(shotSettled).toBe(false)

    await vi.advanceTimersByTimeAsync(SCREEN_TIMEOUT_MS - ACTION_TIMEOUT_MS)
    const shotErr = await shotPending
    expect((shotErr as Error).message).toBe(
      `Action request timed out after ${SCREEN_TIMEOUT_MS}ms`
    )
  })
})
